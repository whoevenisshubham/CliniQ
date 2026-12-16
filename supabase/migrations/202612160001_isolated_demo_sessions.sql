-- M7: Isolated per-session demo workspaces, expiry, and safe session-scoped cleanup
BEGIN;

CREATE TABLE IF NOT EXISTS public.demo_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_token_hash text NOT NULL,
  workspace_id uuid NOT NULL UNIQUE REFERENCES public.workspaces(id) ON DELETE RESTRICT,
  owner_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  owner_auth_user_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('doctor','receptionist','patient','admin','research','nurse')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','expired','cleaned')),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_active_at timestamptz NOT NULL DEFAULT now(),
  idle_expires_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  cleaned_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_demo_sessions_owner_status
  ON public.demo_sessions (owner_user_id, status, expires_at);

CREATE INDEX IF NOT EXISTS idx_demo_sessions_expiry
  ON public.demo_sessions (status, expires_at, idle_expires_at);

ALTER TABLE public.demo_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.demo_sessions FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.demo_sessions TO service_role;

CREATE OR REPLACE FUNCTION public.provision_demo_session(
  p_owner_user_id uuid,
  p_owner_auth_user_id uuid,
  p_role text,
  p_session_token_hash text,
  p_ttl_minutes integer DEFAULT 120,
  p_idle_minutes integer DEFAULT 30
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_baseline_ws uuid := '10000000-0000-4000-8000-000000000001';
  v_ws_id uuid := gen_random_uuid();
  v_session_id uuid := gen_random_uuid();
  v_now timestamptz := now();
  v_expires timestamptz;
  v_idle timestamptz;
  v_ttl int := GREATEST(5, LEAST(COALESCE(p_ttl_minutes, 120), 480));
  v_idle_min int := GREATEST(5, LEAST(COALESCE(p_idle_minutes, 30), v_ttl));
  v_pat1 uuid := '20000000-0000-4000-8000-000000000001';
  v_doc1 uuid := '10000000-0000-4000-8000-000000000101';
BEGIN
  IF p_session_token_hash IS NULL OR length(trim(p_session_token_hash)) < 32 THEN
    RAISE EXCEPTION 'INVALID_DEMO_TOKEN';
  END IF;

  SELECT * INTO v_user
    FROM public.users
   WHERE id = p_owner_user_id
     AND auth_user_id = p_owner_auth_user_id
     AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DEMO_ACTOR_UNAVAILABLE';
  END IF;

  IF v_user.is_demo IS DISTINCT FROM true AND v_user.email NOT LIKE '%@cliniq.demo' AND v_user.email NOT LIKE '%@synthetic.example.test' THEN
    RAISE EXCEPTION 'DEMO_ONLY_REQUIRED';
  END IF;

  v_expires := v_now + make_interval(mins => v_ttl);
  v_idle := v_now + make_interval(mins => v_idle_min);

  INSERT INTO public.workspaces (id, name, is_demo)
  VALUES (v_ws_id, 'Demo Sandbox · ' || left(v_session_id::text, 8), true);

  INSERT INTO public.workspace_memberships (workspace_id, user_id, role, status)
  VALUES (v_ws_id, v_user.id, p_role, 'active');

  -- For non-patient demo roles, grant scoped care access to synthetic baseline patients inside this isolated workspace
  IF p_role IN ('doctor', 'nurse', 'receptionist', 'admin') THEN
    INSERT INTO public.care_relationships (patient_id, workspace_id, provider_id, scope, granted_by)
    SELECT p.id, v_ws_id, v_user.id,
           CASE WHEN p_role = 'receptionist' THEN 'intake' ELSE 'clinical' END,
           v_user.id
      FROM public.patients p
     WHERE p.is_demo = true
        OR EXISTS (
          SELECT 1 FROM public.care_relationships cr
           WHERE cr.patient_id = p.id AND cr.workspace_id = v_baseline_ws AND cr.revoked_at IS NULL
        )
     LIMIT 6
    ON CONFLICT DO NOTHING;
  END IF;

  -- If baseline patient 1 exists, seed 1 isolated starter queue item in this sandbox workspace
  IF EXISTS (SELECT 1 FROM public.patients WHERE id = v_pat1) THEN
    INSERT INTO public.patient_queue (
      patient_id, patient_name, doctor_id, workspace_id, priority, reason, visit_type, status, token_number
    )
    SELECT p.id, p.name,
           CASE WHEN EXISTS (SELECT 1 FROM public.users WHERE id = v_doc1) THEN v_doc1 ELSE v_user.id END,
           v_ws_id, 'normal', 'Isolated demo OPD follow-up', 'appointment', 'waiting', 1
      FROM public.patients p
     WHERE p.id = v_pat1;
  END IF;

  INSERT INTO public.demo_sessions (
    id, session_token_hash, workspace_id, owner_user_id, owner_auth_user_id,
    role, status, created_at, last_active_at, idle_expires_at, expires_at
  )
  VALUES (
    v_session_id, p_session_token_hash, v_ws_id, v_user.id, p_owner_auth_user_id,
    p_role, 'active', v_now, v_now, v_idle, v_expires
  );

  RETURN jsonb_build_object(
    'sessionId', v_session_id,
    'workspaceId', v_ws_id,
    'expiresAt', v_expires,
    'idleExpiresAt', v_idle
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.touch_demo_session(
  p_session_id uuid,
  p_owner_user_id uuid,
  p_token_hash text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_s public.demo_sessions%ROWTYPE;
  v_now timestamptz := now();
  v_new_idle timestamptz;
BEGIN
  SELECT * INTO v_s
    FROM public.demo_sessions
   WHERE id = p_session_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'NOT_FOUND');
  END IF;

  IF v_s.owner_user_id IS DISTINCT FROM p_owner_user_id OR v_s.session_token_hash IS DISTINCT FROM p_token_hash THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'OWNERSHIP_MISMATCH');
  END IF;

  IF v_s.status <> 'active' THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'SESSION_INACTIVE');
  END IF;

  IF v_s.expires_at <= v_now OR v_s.idle_expires_at <= v_now THEN
    UPDATE public.demo_sessions SET status = 'expired' WHERE id = v_s.id AND status = 'active';
    RETURN jsonb_build_object('valid', false, 'reason', 'SESSION_EXPIRED');
  END IF;

  v_new_idle := LEAST(v_s.expires_at, v_now + interval '30 minutes');
  UPDATE public.demo_sessions
     SET last_active_at = v_now,
         idle_expires_at = v_new_idle
   WHERE id = v_s.id;

  RETURN jsonb_build_object(
    'valid', true,
    'sessionId', v_s.id,
    'workspaceId', v_s.workspace_id,
    'expiresAt', v_s.expires_at,
    'idleExpiresAt', v_new_idle
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.cleanup_demo_session(
  p_session_id uuid,
  p_force boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_s public.demo_sessions%ROWTYPE;
  v_baseline_ws uuid := '10000000-0000-4000-8000-000000000001';
  v_now timestamptz := now();
  v_queue_del int := 0;
  v_draft_del int := 0;
  v_bill_del int := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('demo-cleanup:' || p_session_id::text, 0));

  SELECT * INTO v_s
    FROM public.demo_sessions
   WHERE id = p_session_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('cleaned', false, 'reason', 'NOT_FOUND');
  END IF;

  IF v_s.workspace_id = v_baseline_ws THEN
    RETURN jsonb_build_object('cleaned', false, 'reason', 'BASELINE_PROTECTED');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.workspaces WHERE id = v_s.workspace_id AND is_demo = true) THEN
    RETURN jsonb_build_object('cleaned', false, 'reason', 'NON_DEMO_PROTECTED');
  END IF;

  IF v_s.status = 'cleaned' THEN
    RETURN jsonb_build_object('cleaned', true, 'alreadyCleaned', true, 'workspaceId', v_s.workspace_id);
  END IF;

  IF NOT p_force THEN
    IF v_s.status = 'active' AND v_s.expires_at > v_now AND v_s.idle_expires_at > v_now THEN
      RETURN jsonb_build_object('cleaned', false, 'reason', 'ACTIVE_SESSION');
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.consultations c
       WHERE c.workspace_id = v_s.workspace_id
         AND c.status = 'active'
         AND c.started_at > v_now - interval '5 minutes'
    ) THEN
      RETURN jsonb_build_object('cleaned', false, 'reason', 'ACTIVE_CONSULTATION_GRACE');
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.speech_operations so
       JOIN public.consultations c ON c.id = so.consultation_id
       WHERE c.workspace_id = v_s.workspace_id
         AND so.status = 'transmitting'
    ) THEN
      RETURN jsonb_build_object('cleaned', false, 'reason', 'ACTIVE_SPEECH_OPERATION');
    END IF;
  END IF;

  -- Revoke memberships & care relationships first so any returning token loses access immediately
  UPDATE public.workspace_memberships
     SET status = 'inactive'
   WHERE workspace_id = v_s.workspace_id
     AND status = 'active';

  UPDATE public.care_relationships
     SET revoked_at = v_now
   WHERE workspace_id = v_s.workspace_id
     AND revoked_at IS NULL;

  -- Delete mutable workspace-scoped working records (never touch immutable emr_versions or audit_log)
  DELETE FROM public.queue_vital_events
   WHERE queue_id IN (SELECT id FROM public.patient_queue WHERE workspace_id = v_s.workspace_id);

  DELETE FROM public.patient_queue WHERE workspace_id = v_s.workspace_id;
  GET DIAGNOSTICS v_queue_del = ROW_COUNT;

  DELETE FROM public.safety_alerts
   WHERE consultation_id IN (SELECT id FROM public.consultations WHERE workspace_id = v_s.workspace_id);

  DELETE FROM public.billing_drafts
   WHERE consultation_id IN (SELECT id FROM public.consultations WHERE workspace_id = v_s.workspace_id);
  GET DIAGNOSTICS v_bill_del = ROW_COUNT;

  DELETE FROM public.clinical_proposals
   WHERE consultation_id IN (SELECT id FROM public.consultations WHERE workspace_id = v_s.workspace_id);

  DELETE FROM public.clinical_segments
   WHERE consultation_id IN (SELECT id FROM public.consultations WHERE workspace_id = v_s.workspace_id);

  DELETE FROM public.clinical_drafts
   WHERE consultation_id IN (
     SELECT id FROM public.consultations
      WHERE workspace_id = v_s.workspace_id
        AND NOT EXISTS (SELECT 1 FROM public.emr_versions ev WHERE ev.consultation_id = consultations.id)
   );
  GET DIAGNOSTICS v_draft_del = ROW_COUNT;

  UPDATE public.demo_sessions
     SET status = 'cleaned',
         cleaned_at = v_now
   WHERE id = v_s.id;

  RETURN jsonb_build_object(
    'cleaned', true,
    'alreadyCleaned', false,
    'workspaceId', v_s.workspace_id,
    'deletedCounts', jsonb_build_object(
      'queue', v_queue_del,
      'billingDrafts', v_bill_del,
      'clinicalDrafts', v_draft_del
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.cleanup_expired_demo_sessions(p_limit integer DEFAULT 20)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row record;
  v_results jsonb := '[]'::jsonb;
  v_lim int := GREATEST(1, LEAST(COALESCE(p_limit, 20), 100));
BEGIN
  FOR v_row IN
    SELECT id
      FROM public.demo_sessions
     WHERE status IN ('active', 'expired')
       AND (expires_at <= now() OR idle_expires_at <= now() OR status = 'expired')
     ORDER BY expires_at ASC
     LIMIT v_lim
  LOOP
    v_results := v_results || jsonb_build_array(public.cleanup_demo_session(v_row.id, false));
  END LOOP;
  RETURN jsonb_build_object('processed', jsonb_array_length(v_results), 'results', v_results);
END;
$$;

REVOKE ALL ON FUNCTION public.provision_demo_session(uuid, uuid, text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provision_demo_session(uuid, uuid, text, text, integer, integer) TO service_role;

REVOKE ALL ON FUNCTION public.touch_demo_session(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.touch_demo_session(uuid, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.cleanup_demo_session(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_demo_session(uuid, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.cleanup_expired_demo_sessions(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_demo_sessions(integer) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
