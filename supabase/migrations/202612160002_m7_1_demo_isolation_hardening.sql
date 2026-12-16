-- M7.1: Demo isolation assurance, auth_session_id RLS binding, baseline immutability & safe cleanup
BEGIN;

-- 1. Bind demo_sessions to verified Supabase Auth session_id and track retirement
ALTER TABLE public.demo_sessions
  ADD COLUMN IF NOT EXISTS auth_session_id text,
  ADD COLUMN IF NOT EXISTS retired_at timestamptz,
  ADD COLUMN IF NOT EXISTS patient_id uuid REFERENCES public.patients(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_demo_sessions_auth_session
  ON public.demo_sessions (owner_user_id, auth_session_id, status)
  WHERE status = 'active';

-- 2. Scope sandbox-cloned patients to their isolated demo workspace
ALTER TABLE public.patients
  ADD COLUMN IF NOT EXISTS demo_workspace_id uuid REFERENCES public.workspaces(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_patients_demo_workspace
  ON public.patients (demo_workspace_id)
  WHERE demo_workspace_id IS NOT NULL;

-- 3. Outbox queue for async Storage object cleanup after demo session expiry/cleanup
CREATE TABLE IF NOT EXISTS public.demo_storage_cleanup_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.demo_sessions(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  bucket_id text NOT NULL,
  object_key text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'deleted', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  UNIQUE (session_id, bucket_id, object_key)
);

ALTER TABLE public.demo_storage_cleanup_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.demo_storage_cleanup_queue FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.demo_storage_cleanup_queue TO service_role;

-- 4. Protect shared baseline synthetic records from accidental or adversarial mutation
CREATE OR REPLACE FUNCTION private.protect_baseline_demo_records()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  IF current_setting('app.allow_baseline_maintenance', true) = 'true' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'patients' THEN
    IF OLD.is_demo = true AND OLD.demo_workspace_id IS NULL THEN
      RAISE EXCEPTION 'BASELINE_DEMO_IMMUTABLE' USING ERRCODE = '42501';
    END IF;
  ELSIF TG_TABLE_NAME = 'workspaces' THEN
    IF OLD.id = '10000000-0000-4000-8000-000000000001'::uuid THEN
      RAISE EXCEPTION 'BASELINE_DEMO_IMMUTABLE' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_baseline_patients ON public.patients;
CREATE TRIGGER trg_protect_baseline_patients
  BEFORE UPDATE OR DELETE ON public.patients
  FOR EACH ROW
  EXECUTE FUNCTION private.protect_baseline_demo_records();

DROP TRIGGER IF EXISTS trg_protect_baseline_workspace ON public.workspaces;
CREATE TRIGGER trg_protect_baseline_workspace
  BEFORE UPDATE OR DELETE ON public.workspaces
  FOR EACH ROW
  EXECUTE FUNCTION private.protect_baseline_demo_records();

-- 5. Session-bound RLS helpers in private schema
CREATE OR REPLACE FUNCTION private.is_demo_user(u_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.users u
     WHERE u.id = u_id
       AND (u.is_demo = true OR lower(u.email) LIKE '%@cliniq.demo')
  )
$$;

CREATE OR REPLACE FUNCTION private.current_demo_session_workspace()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT ds.workspace_id
    FROM public.demo_sessions ds
    JOIN public.users u ON u.id = ds.owner_user_id
   WHERE u.auth_user_id = auth.uid()
     AND u.is_active = true
     AND ds.status = 'active'
     AND ds.expires_at > now()
     AND ds.idle_expires_at > now()
     AND (
       ds.auth_session_id IS NULL
       OR ds.auth_session_id = auth.jwt()->>'session_id'
     )
   ORDER BY ds.created_at DESC
   LIMIT 1
$$;

-- Demo users MUST have an active demo_sessions row matching their Auth session_id;
-- otherwise private.current_app_user_id() returns NULL (fail-closed across all RLS & RPCs).
CREATE OR REPLACE FUNCTION private.current_app_user_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT u.id
    FROM public.users u
   WHERE u.auth_user_id = auth.uid()
     AND u.is_active = true
     AND EXISTS (
       SELECT 1
         FROM auth.sessions s
        WHERE s.user_id = auth.uid()
          AND s.id::text = auth.jwt()->>'session_id'
     )
     AND (
       NOT (u.is_demo = true OR lower(u.email) LIKE '%@cliniq.demo')
       OR EXISTS (
         SELECT 1
           FROM public.demo_sessions ds
          WHERE ds.owner_user_id = u.id
            AND ds.status = 'active'
            AND ds.expires_at > now()
            AND ds.idle_expires_at > now()
            AND (
              ds.auth_session_id IS NULL
              OR ds.auth_session_id = auth.jwt()->>'session_id'
            )
       )
     )
$$;

CREATE OR REPLACE FUNCTION private.has_workspace_role(w uuid, roles text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.workspace_memberships m
      JOIN public.users u ON u.id = m.user_id
     WHERE m.workspace_id = w
       AND m.user_id = private.current_app_user_id()
       AND m.status = 'active'
       AND m.role = ANY(roles)
       AND u.role = m.role
       AND (
         NOT (u.is_demo = true OR lower(u.email) LIKE '%@cliniq.demo')
         OR w = private.current_demo_session_workspace()
       )
  )
$$;

CREATE OR REPLACE FUNCTION private.owns_patient(p uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.patients pat
      LEFT JOIN public.users u ON u.id = pat.user_id
     WHERE pat.id = p
       AND (
         (
           pat.user_id = private.current_app_user_id()
           AND NOT COALESCE(u.is_demo = true OR lower(u.email) LIKE '%@cliniq.demo', false)
         )
         OR EXISTS (
           SELECT 1
             FROM public.demo_sessions ds
            WHERE ds.owner_user_id = private.current_app_user_id()
              AND ds.status = 'active'
              AND ds.expires_at > now()
              AND ds.idle_expires_at > now()
              AND (ds.auth_session_id IS NULL OR ds.auth_session_id = auth.jwt()->>'session_id')
              AND ds.patient_id = pat.id
              AND pat.demo_workspace_id = ds.workspace_id
         )
       )
  )
$$;

REVOKE ALL ON FUNCTION private.protect_baseline_demo_records() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.is_demo_user(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.current_demo_session_workspace() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.is_demo_user(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION private.current_demo_session_workspace() TO authenticated;

-- Restrict memberships_self for demo accounts to only the active session's workspace
DROP POLICY IF EXISTS memberships_self ON public.workspace_memberships;
CREATE POLICY memberships_self ON public.workspace_memberships
  FOR SELECT TO authenticated
  USING (
    user_id = private.current_app_user_id()
    AND (
      NOT private.is_demo_user(user_id)
      OR workspace_id = private.current_demo_session_workspace()
    )
  );

-- 6. Hardened provision_demo_session: role match, auth_session_id binding, cloned patients, no admin clinical grant
DROP FUNCTION IF EXISTS public.provision_demo_session(uuid, uuid, text, text, integer, integer);

CREATE OR REPLACE FUNCTION public.provision_demo_session(
  p_owner_user_id uuid,
  p_owner_auth_user_id uuid,
  p_role text,
  p_session_token_hash text,
  p_ttl_minutes integer DEFAULT 120,
  p_idle_minutes integer DEFAULT 30,
  p_auth_session_id text DEFAULT NULL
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
  v_doc1 uuid := '10000000-0000-4000-8000-000000000101';
  v_first_cloned_pat uuid;
  v_first_cloned_name text;
  v_old record;
BEGIN
  IF p_session_token_hash IS NULL OR length(trim(p_session_token_hash)) < 32 THEN
    RAISE EXCEPTION 'INVALID_DEMO_TOKEN';
  END IF;

  IF p_role NOT IN ('doctor', 'receptionist', 'patient', 'admin', 'research', 'nurse') THEN
    RAISE EXCEPTION 'UNSUPPORTED_DEMO_ROLE';
  END IF;

  SELECT * INTO v_user
    FROM public.users
   WHERE id = p_owner_user_id
     AND auth_user_id = p_owner_auth_user_id
     AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DEMO_ACTOR_UNAVAILABLE';
  END IF;

  IF v_user.role IS DISTINCT FROM p_role THEN
    RAISE EXCEPTION 'DEMO_ROLE_MISMATCH';
  END IF;

  IF v_user.is_demo IS DISTINCT FROM true AND lower(v_user.email) NOT LIKE '%@cliniq.demo' AND lower(v_user.email) NOT LIKE '%@synthetic.example.test' THEN
    RAISE EXCEPTION 'DEMO_ONLY_REQUIRED';
  END IF;

  -- Retire any prior active demo session bound to this exact Auth session_id
  IF p_auth_session_id IS NOT NULL AND length(trim(p_auth_session_id)) > 0 THEN
    FOR v_old IN
      SELECT id, workspace_id
        FROM public.demo_sessions
       WHERE owner_user_id = v_user.id
         AND auth_session_id = p_auth_session_id
         AND status = 'active'
    LOOP
      UPDATE public.demo_sessions
         SET status = 'expired',
             retired_at = v_now
       WHERE id = v_old.id;

      UPDATE public.workspace_memberships
         SET status = 'inactive'
       WHERE workspace_id = v_old.workspace_id
         AND status = 'active';

      UPDATE public.care_relationships
         SET revoked_at = v_now
       WHERE workspace_id = v_old.workspace_id
         AND revoked_at IS NULL;
    END LOOP;
  END IF;

  v_expires := v_now + make_interval(mins => v_ttl);
  v_idle := v_now + make_interval(mins => v_idle_min);

  INSERT INTO public.workspaces (id, name, is_demo)
  VALUES (v_ws_id, 'Demo Sandbox · ' || left(v_session_id::text, 8), true);

  IF p_role <> 'patient' THEN
    INSERT INTO public.workspace_memberships (workspace_id, user_id, role, status)
    VALUES (v_ws_id, v_user.id, p_role, 'active');
  END IF;

  -- Clone deterministic baseline patients into session-owned rows so baseline remains immutable
  IF p_role = 'patient' THEN
    INSERT INTO public.patients (
      user_id, name, dob, gender, blood_group, allergies, chronic_conditions,
      phone, address, emergency_contact, is_demo, demo_workspace_id
    )
    SELECT NULL, p.name, p.dob, p.gender, p.blood_group, p.allergies, p.chronic_conditions,
           p.phone, p.address, p.emergency_contact, true, v_ws_id
      FROM public.patients p
     WHERE p.demo_workspace_id IS NULL
       AND (p.user_id = v_user.id OR p.id = '20000000-0000-4000-8000-000000000001'::uuid)
     ORDER BY (p.user_id = v_user.id) DESC, p.created_at ASC, p.id ASC
     LIMIT 1
    RETURNING id, name INTO v_first_cloned_pat, v_first_cloned_name;

    IF v_first_cloned_pat IS NULL THEN
      INSERT INTO public.patients (user_id, name, is_demo, demo_workspace_id)
      VALUES (NULL, v_user.name, true, v_ws_id)
      RETURNING id, name INTO v_first_cloned_pat, v_first_cloned_name;
    END IF;
  ELSIF p_role IN ('doctor', 'nurse', 'receptionist') THEN
    WITH src AS (
      SELECT p.*
        FROM public.patients p
       WHERE p.demo_workspace_id IS NULL
         AND (
           p.is_demo = true
           OR EXISTS (
             SELECT 1 FROM public.care_relationships cr
              WHERE cr.patient_id = p.id
                AND cr.workspace_id = v_baseline_ws
                AND cr.revoked_at IS NULL
           )
         )
       ORDER BY p.created_at ASC, p.id ASC
       LIMIT 6
    ),
    cloned AS (
      INSERT INTO public.patients (
        user_id, name, dob, gender, blood_group, allergies, chronic_conditions,
        phone, address, emergency_contact, is_demo, demo_workspace_id
      )
      SELECT NULL, s.name, s.dob, s.gender, s.blood_group, s.allergies, s.chronic_conditions,
             s.phone, s.address, s.emergency_contact, true, v_ws_id
        FROM src s
      RETURNING id, name
    )
    INSERT INTO public.care_relationships (patient_id, workspace_id, provider_id, scope, granted_by)
    SELECT c.id, v_ws_id, v_user.id,
           CASE WHEN p_role = 'receptionist' THEN 'intake' ELSE 'clinical' END,
           v_user.id
      FROM cloned c
    ON CONFLICT DO NOTHING;

    SELECT id, name INTO v_first_cloned_pat, v_first_cloned_name
      FROM public.patients
     WHERE demo_workspace_id = v_ws_id
     ORDER BY created_at ASC, id ASC
     LIMIT 1;
  END IF;

  -- Seed 1 isolated starter queue item referencing the sandbox-cloned patient
  IF v_first_cloned_pat IS NOT NULL AND p_role IN ('doctor', 'receptionist', 'nurse', 'patient') THEN
    INSERT INTO public.patient_queue (
      patient_id, patient_name, doctor_id, workspace_id, priority, reason, visit_type, status, queue_number
    )
    VALUES (
      v_first_cloned_pat,
      v_first_cloned_name,
      CASE
        WHEN p_role = 'doctor' THEN v_user.id
        WHEN EXISTS (SELECT 1 FROM public.users WHERE id = v_doc1) THEN v_doc1
        ELSE v_user.id
      END,
      v_ws_id,
      'normal',
      'Isolated demo OPD follow-up',
      'appointment',
      'waiting',
      1
    );
  END IF;

  INSERT INTO public.demo_sessions (
    id, session_token_hash, workspace_id, owner_user_id, owner_auth_user_id,
    role, status, created_at, last_active_at, idle_expires_at, expires_at, auth_session_id, patient_id
  )
  VALUES (
    v_session_id, p_session_token_hash, v_ws_id, v_user.id, p_owner_auth_user_id,
    p_role, 'active', v_now, v_now, v_idle, v_expires, NULLIF(trim(p_auth_session_id), ''),
    CASE WHEN p_role = 'patient' THEN v_first_cloned_pat ELSE NULL END
  );

  RETURN jsonb_build_object(
    'sessionId', v_session_id,
    'workspaceId', v_ws_id,
    'expiresAt', v_expires,
    'idleExpiresAt', v_idle
  );
END;
$$;

-- 7. Retire demo session explicitly on logout or rotation
CREATE OR REPLACE FUNCTION public.retire_demo_session(
  p_session_id uuid,
  p_owner_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_s public.demo_sessions%ROWTYPE;
  v_now timestamptz := now();
BEGIN
  SELECT * INTO v_s
    FROM public.demo_sessions
   WHERE id = p_session_id
     AND owner_user_id = p_owner_user_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('retired', false, 'reason', 'NOT_FOUND');
  END IF;

  IF v_s.status = 'cleaned' THEN
    RETURN jsonb_build_object('retired', true, 'alreadyCleaned', true);
  END IF;

  UPDATE public.demo_sessions
     SET status = 'expired',
         retired_at = COALESCE(retired_at, v_now)
   WHERE id = v_s.id
     AND status = 'active';

  UPDATE public.workspace_memberships
     SET status = 'inactive'
   WHERE workspace_id = v_s.workspace_id
     AND status = 'active';

  UPDATE public.care_relationships
     SET revoked_at = v_now
   WHERE workspace_id = v_s.workspace_id
     AND revoked_at IS NULL;

  RETURN jsonb_build_object('retired', true, 'sessionId', v_s.id, 'workspaceId', v_s.workspace_id);
END;
$$;

-- 8. Harden cleanup_demo_session: check active jobs/AI ops, enqueue Storage cleanup, clean cloned patients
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
  v_storage_queued int := 0;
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

    IF EXISTS (
      SELECT 1 FROM public.document_jobs dj
       JOIN public.documents d ON d.id = dj.document_id
       JOIN public.patients p ON p.id = d.patient_id
       WHERE p.demo_workspace_id = v_s.workspace_id
         AND dj.status IN ('queued', 'running')
    ) THEN
      RETURN jsonb_build_object('cleaned', false, 'reason', 'ACTIVE_DOCUMENT_JOB');
    END IF;
  END IF;

  -- Revoke memberships & care relationships immediately
  UPDATE public.workspace_memberships
     SET status = 'inactive'
   WHERE workspace_id = v_s.workspace_id
     AND status = 'active';

  UPDATE public.care_relationships
     SET revoked_at = v_now
   WHERE workspace_id = v_s.workspace_id
     AND revoked_at IS NULL;

  -- Enqueue Storage objects owned by this sandbox's cloned patients for async deletion
  INSERT INTO public.demo_storage_cleanup_queue (session_id, workspace_id, bucket_id, object_key)
  SELECT v_s.id, v_s.workspace_id, 'clinical-documents', dv.object_key
    FROM public.document_versions dv
    JOIN public.documents d ON d.id = dv.document_id
    JOIN public.patients p ON p.id = d.patient_id
   WHERE p.demo_workspace_id = v_s.workspace_id
  ON CONFLICT (session_id, bucket_id, object_key) DO NOTHING;
  GET DIAGNOSTICS v_storage_queued = ROW_COUNT;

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

  DELETE FROM public.appointments
   WHERE patient_id IN (SELECT id FROM public.patients WHERE demo_workspace_id = v_s.workspace_id);

  DELETE FROM public.family_members
   WHERE patient_id IN (SELECT id FROM public.patients WHERE demo_workspace_id = v_s.workspace_id);

  DELETE FROM public.health_scores
   WHERE patient_id IN (SELECT id FROM public.patients WHERE demo_workspace_id = v_s.workspace_id);

  UPDATE public.demo_sessions
     SET status = 'cleaned',
         cleaned_at = v_now
   WHERE id = v_s.id;

  RETURN jsonb_build_object(
    'cleaned', true,
    'alreadyCleaned', false,
    'workspaceId', v_s.workspace_id,
    'storageQueued', v_storage_queued,
    'deletedCounts', jsonb_build_object(
      'queue', v_queue_del,
      'billingDrafts', v_bill_del,
      'clinicalDrafts', v_draft_del
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.provision_demo_session(uuid, uuid, text, text, integer, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provision_demo_session(uuid, uuid, text, text, integer, integer, text) TO service_role;

REVOKE ALL ON FUNCTION public.retire_demo_session(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retire_demo_session(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.cleanup_demo_session(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_demo_session(uuid, boolean) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
