-- M8: Private Realtime Broadcast RLS authorization & strict Storage cleanup recovery
BEGIN;

-- 1. Strict topic authorization helper for clinic-queue:{workspace_uuid}
CREATE OR REPLACE FUNCTION private.can_subscribe_clinic_queue(p_topic text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT CASE
    WHEN p_topic IS NULL OR p_topic !~ '^clinic-queue:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN false
    ELSE (
      private.has_workspace_role(
        split_part(p_topic, ':', 2)::uuid,
        ARRAY['doctor', 'receptionist', 'nurse', 'admin']
      )
      OR EXISTS (
        SELECT 1
          FROM public.users u
         WHERE u.id = private.current_app_user_id()
           AND u.role = 'patient'
           AND (
             EXISTS (
               SELECT 1
                 FROM public.demo_sessions ds
                WHERE ds.owner_user_id = u.id
                  AND ds.workspace_id = split_part(p_topic, ':', 2)::uuid
                  AND ds.status = 'active'
                  AND ds.expires_at > now()
                  AND ds.idle_expires_at > now()
                  AND ds.auth_session_id = auth.jwt()->>'session_id'
             )
             OR (
               NOT (u.is_demo = true OR lower(u.email) LIKE '%@cliniq.demo')
               AND EXISTS (
                 SELECT 1
                   FROM public.care_relationships cr
                  WHERE cr.workspace_id = split_part(p_topic, ':', 2)::uuid
                    AND cr.revoked_at IS NULL
                    AND private.owns_patient(cr.patient_id)
               )
             )
           )
      )
    )
  END
$$;

REVOKE ALL ON FUNCTION private.can_subscribe_clinic_queue(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.can_subscribe_clinic_queue(text) TO authenticated;

-- Enforce RLS on realtime.messages for private clinic-queue channels (no blanket USING (true), no client INSERT)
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
        extension IN ('broadcast', 'presence')
        AND private.can_subscribe_clinic_queue(topic)
      );
  END IF;
END $$;

-- 2. Tighten Storage object-key validation to strict UUID/UUID in claim_demo_storage_cleanup
CREATE OR REPLACE FUNCTION public.claim_demo_storage_cleanup(
  p_worker_id text,
  p_limit integer DEFAULT 20
)
RETURNS SETOF public.demo_storage_cleanup_queue
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_lim int := GREATEST(1, LEAST(COALESCE(p_limit, 20), 100));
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

-- 3. Operator-only explicit recovery for failed Storage outbox items (preserves attempts & active guards)
CREATE OR REPLACE FUNCTION public.requeue_failed_demo_storage_cleanup(
  p_item_ids uuid[],
  p_operator_note text DEFAULT 'operator_retry'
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
BEGIN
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
    IF NOT FOUND OR v_session.workspace_id IS DISTINCT FROM v_item.workspace_id THEN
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

    UPDATE public.demo_storage_cleanup_queue
       SET status = 'pending',
           claim_token = NULL,
           lease_until = NULL,
           next_retry_at = v_now,
           error_code = left(COALESCE(NULLIF(trim(p_operator_note), ''), 'operator_retry'), 64)
     WHERE id = v_item.id;

    UPDATE public.demo_sessions
       SET status = 'cleanup_pending'
     WHERE id = v_session.id
       AND status = 'cleanup_failed';

    v_requeued := v_requeued + 1;
  END LOOP;

  RETURN jsonb_build_object('requeued', v_requeued, 'skipped', v_skipped);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_demo_storage_cleanup(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_demo_storage_cleanup(text, integer) TO service_role;

REVOKE ALL ON FUNCTION public.requeue_failed_demo_storage_cleanup(uuid[], text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.requeue_failed_demo_storage_cleanup(uuid[], text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
