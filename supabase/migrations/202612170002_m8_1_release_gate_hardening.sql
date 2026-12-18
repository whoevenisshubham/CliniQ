-- M8.1: Least-privilege Broadcast-only Realtime RLS & operator recovery audit trail
BEGIN;

-- 1. Restrict realtime.messages policy to 'broadcast' only (Presence is unused)
DO $$
BEGIN
  IF to_regclass('realtime.messages') IS NOT NULL THEN
    ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS clinic_queue_private_read ON realtime.messages;
    CREATE POLICY clinic_queue_private_read
      ON realtime.messages
      FOR SELECT
      TO authenticated
      USING (
        extension = 'broadcast'
        AND private.can_subscribe_clinic_queue(topic)
      );
  END IF;
END $$;

-- 2. Service-role-only audit table for operator Storage cleanup requeue actions
CREATE TABLE IF NOT EXISTS public.demo_cleanup_operator_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL REFERENCES public.demo_storage_cleanup_queue(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.demo_sessions(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  prior_status text NOT NULL,
  new_status text NOT NULL,
  attempt_count integer NOT NULL,
  recovery_reason text NOT NULL CHECK (recovery_reason IN ('OPERATOR_RETRY', 'TRANSIENT_STORAGE_RECOVERY', 'INCIDENT_REQUEUE')),
  operator_source text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.demo_cleanup_operator_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.demo_cleanup_operator_audit FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.demo_cleanup_operator_audit TO service_role;

-- 3. Bound claim_demo_storage_cleanup default batch to 10 (well within 2-minute lease)
CREATE OR REPLACE FUNCTION public.claim_demo_storage_cleanup(
  p_worker_id text,
  p_limit integer DEFAULT 10
)
RETURNS SETOF public.demo_storage_cleanup_queue
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_lim int := GREATEST(1, LEAST(COALESCE(p_limit, 10), 25));
  v_token uuid := gen_random_uuid();
BEGIN
  RETURN QUERY
  WITH claimed AS (
    SELECT q.id
      FROM public.demo_storage_cleanup_queue q
     WHERE q.status = 'pending'
       AND q.next_retry_at <= v_now
       AND (q.lease_until IS NULL OR q.lease_until <= v_now)
       AND q.bucket_id = 'clinical-documents'
       AND q.object_key ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     ORDER BY q.created_at ASC
     LIMIT v_lim
     FOR UPDATE SKIP LOCKED
  )
  UPDATE public.demo_storage_cleanup_queue q
     SET claim_token = v_token,
         claimed_by = left(COALESCE(NULLIF(trim(p_worker_id), ''), 'worker'), 80),
         lease_until = v_now + interval '2 minutes'
    FROM claimed c
   WHERE q.id = c.id
  RETURNING q.*;
END;
$$;

-- 4. Preserve original error_code, enforce allowlisted recovery reason, and write audit record
DROP FUNCTION IF EXISTS public.requeue_failed_demo_storage_cleanup(uuid[], text);

CREATE OR REPLACE FUNCTION public.requeue_failed_demo_storage_cleanup(
  p_item_ids uuid[],
  p_recovery_reason text DEFAULT 'OPERATOR_RETRY',
  p_operator_source text DEFAULT 'cli'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item public.demo_storage_cleanup_queue%ROWTYPE;
  v_session public.demo_sessions%ROWTYPE;
  v_requeued int := 0;
  v_skipped int := 0;
  v_now timestamptz := now();
  v_source text := left(COALESCE(NULLIF(trim(p_operator_source), ''), 'cli'), 40);
BEGIN
  IF p_recovery_reason NOT IN ('OPERATOR_RETRY', 'TRANSIENT_STORAGE_RECOVERY', 'INCIDENT_REQUEUE') THEN
    RAISE EXCEPTION 'INVALID_RECOVERY_REASON';
  END IF;

  IF p_item_ids IS NULL OR array_length(p_item_ids, 1) IS NULL THEN
    RETURN jsonb_build_object('requeued', 0, 'skipped', 0);
  END IF;

  FOR v_item IN
    SELECT *
      FROM public.demo_storage_cleanup_queue
     WHERE id = ANY(p_item_ids)
     FOR UPDATE
  LOOP
    IF v_item.status <> 'failed'
       OR v_item.bucket_id <> 'clinical-documents'
       OR v_item.object_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    SELECT * INTO v_session FROM public.demo_sessions WHERE id = v_item.session_id FOR UPDATE;
    IF NOT FOUND
       OR v_session.workspace_id IS DISTINCT FROM v_item.workspace_id
       OR v_session.status NOT IN ('expired', 'retired', 'cleanup_pending', 'cleanup_failed') THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    IF EXISTS (SELECT 1 FROM public.consultations c WHERE c.workspace_id = v_session.workspace_id AND c.status = 'active')
       OR EXISTS (SELECT 1 FROM public.speech_operations so JOIN public.consultations c ON c.id = so.consultation_id WHERE c.workspace_id = v_session.workspace_id AND so.status IN ('admitted', 'transmitting', 'responded', 'outcome_unknown'))
       OR EXISTS (SELECT 1 FROM public.document_jobs dj JOIN public.documents d ON d.id = dj.document_id JOIN public.patients p ON p.id = d.patient_id WHERE p.demo_workspace_id = v_session.workspace_id AND dj.status IN ('queued', 'running'))
       OR EXISTS (SELECT 1 FROM public.upload_operations uo JOIN public.patients p ON p.id = uo.patient_id WHERE p.demo_workspace_id = v_session.workspace_id AND uo.state IN ('reserved', 'stored', 'cleaning')) THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    -- Preserve original v_item.error_code!
    UPDATE public.demo_storage_cleanup_queue
       SET status = 'pending',
           claim_token = NULL,
           lease_until = NULL,
           next_retry_at = v_now
     WHERE id = v_item.id;

    UPDATE public.demo_sessions
       SET status = 'cleanup_pending'
     WHERE id = v_session.id
       AND status = 'cleanup_failed';

    INSERT INTO public.demo_cleanup_operator_audit (
      item_id, session_id, workspace_id, prior_status, new_status,
      attempt_count, recovery_reason, operator_source
    )
    VALUES (
      v_item.id, v_item.session_id, v_item.workspace_id, v_item.status, 'pending',
      v_item.attempts, p_recovery_reason, v_source
    );

    v_requeued := v_requeued + 1;
  END LOOP;

  RETURN jsonb_build_object('requeued', v_requeued, 'skipped', v_skipped);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_demo_storage_cleanup(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_demo_storage_cleanup(text, integer) TO service_role;

REVOKE ALL ON FUNCTION public.requeue_failed_demo_storage_cleanup(uuid[], text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.requeue_failed_demo_storage_cleanup(uuid[], text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
