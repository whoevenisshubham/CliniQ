-- M7.2: Mandatory Auth-session binding, race-safe uniqueness, atomic rotation & truthful cleanup lifecycle
BEGIN;

-- 1. Retire any legacy active demo sessions that lack a non-empty auth_session_id
DO $$
DECLARE
  v_now timestamptz := now();
  v_row record;
BEGIN
  FOR v_row IN
    SELECT id, workspace_id
      FROM public.demo_sessions
     WHERE status = 'active'
       AND (auth_session_id IS NULL OR length(trim(auth_session_id)) = 0)
  LOOP
    UPDATE public.demo_sessions
       SET status = 'expired',
           retired_at = COALESCE(retired_at, v_now)
     WHERE id = v_row.id;

    UPDATE public.workspace_memberships
       SET status = 'inactive'
     WHERE workspace_id = v_row.workspace_id
       AND status = 'active';

    UPDATE public.care_relationships
       SET revoked_at = v_now
     WHERE workspace_id = v_row.workspace_id
       AND revoked_at IS NULL;
  END LOOP;
END $$;

-- 2. Expand demo_sessions lifecycle states, enforce mandatory auth_session_id on active rows, and enforce unique active index
ALTER TABLE public.demo_sessions DROP CONSTRAINT IF EXISTS demo_sessions_status_check;
ALTER TABLE public.demo_sessions
  ADD CONSTRAINT demo_sessions_status_check
  CHECK (status IN ('active', 'expired', 'retired', 'cleanup_pending', 'cleaned', 'cleanup_failed'));

ALTER TABLE public.demo_sessions DROP CONSTRAINT IF EXISTS demo_sessions_active_auth_session_chk;
ALTER TABLE public.demo_sessions
  ADD CONSTRAINT demo_sessions_active_auth_session_chk
  CHECK (status <> 'active' OR (auth_session_id IS NOT NULL AND length(trim(auth_session_id)) > 0));

DROP INDEX IF EXISTS public.idx_demo_sessions_auth_session;
CREATE UNIQUE INDEX idx_demo_sessions_active_owner_auth_uniq
  ON public.demo_sessions (owner_user_id, auth_session_id)
  WHERE status = 'active';

-- 3. Add lease/claim/retry columns to demo_storage_cleanup_queue
ALTER TABLE public.demo_storage_cleanup_queue
  ADD COLUMN IF NOT EXISTS claim_token uuid,
  ADD COLUMN IF NOT EXISTS claimed_by text,
  ADD COLUMN IF NOT EXISTS lease_until timestamptz,
  ADD COLUMN IF NOT EXISTS next_retry_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_demo_storage_cleanup_claim
  ON public.demo_storage_cleanup_queue (status, next_retry_at, lease_until);

-- 4. Remove NULL auth_session_id wildcard from all PostgreSQL RLS helpers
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
     AND ds.auth_session_id = auth.jwt()->>'session_id'
   ORDER BY ds.created_at DESC
   LIMIT 1
$$;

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
            AND ds.auth_session_id = auth.jwt()->>'session_id'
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
              AND ds.auth_session_id = auth.jwt()->>'session_id'
              AND ds.patient_id = pat.id
              AND pat.demo_workspace_id = ds.workspace_id
         )
       )
  )
$$;

-- 5. Shared internal sandbox creation helper (used by provision_demo_session and rotate_demo_session)
CREATE OR REPLACE FUNCTION private._create_demo_sandbox(
  p_user public.users,
  p_role text,
  p_session_token_hash text,
  p_auth_session_id text,
  p_ttl_minutes integer,
  p_idle_minutes integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_baseline_ws uuid := '10000000-0000-4000-8000-000000000001';
  v_ws_id uuid := gen_random_uuid();
  v_session_id uuid := gen_random_uuid();
  v_now timestamptz := now();
  v_ttl int := GREATEST(5, LEAST(COALESCE(p_ttl_minutes, 120), 480));
  v_idle_min int := GREATEST(5, LEAST(COALESCE(p_idle_minutes, 30), v_ttl));
  v_expires timestamptz := v_now + make_interval(mins => v_ttl);
  v_idle timestamptz := v_now + make_interval(mins => v_idle_min);
  v_first_cloned_pat uuid;
  v_first_cloned_name text;
BEGIN
  INSERT INTO public.workspaces (id, name, is_demo)
  VALUES (v_ws_id, 'Demo Sandbox · ' || left(v_session_id::text, 8), true);

  IF p_role <> 'patient' THEN
    INSERT INTO public.workspace_memberships (workspace_id, user_id, role, status)
    VALUES (v_ws_id, p_user.id, p_role, 'active');
  END IF;

  IF p_role = 'patient' THEN
    INSERT INTO public.patients (
      user_id, name, dob, gender, blood_group, allergies, chronic_conditions,
      phone, address, emergency_contact, is_demo, demo_workspace_id
    )
    SELECT NULL, p.name, p.dob, p.gender, p.blood_group, p.allergies, p.chronic_conditions,
           p.phone, p.address, p.emergency_contact, true, v_ws_id
      FROM public.patients p
     WHERE p.demo_workspace_id IS NULL
       AND (p.user_id = p_user.id OR p.id = '20000000-0000-4000-8000-000000000001'::uuid)
     ORDER BY (p.user_id = p_user.id) DESC, p.created_at ASC, p.id ASC
     LIMIT 1
    RETURNING id, name INTO v_first_cloned_pat, v_first_cloned_name;

    IF v_first_cloned_pat IS NULL THEN
      INSERT INTO public.patients (user_id, name, is_demo, demo_workspace_id)
      VALUES (NULL, p_user.name, true, v_ws_id)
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
    SELECT c.id, v_ws_id, p_user.id,
           CASE WHEN p_role = 'doctor' THEN 'clinical' ELSE 'intake' END,
           p_user.id
      FROM cloned c
    ON CONFLICT DO NOTHING;

    SELECT id, name INTO v_first_cloned_pat, v_first_cloned_name
      FROM public.patients
     WHERE demo_workspace_id = v_ws_id
     ORDER BY created_at ASC, id ASC
     LIMIT 1;
  END IF;

  -- Seed starter queue row only with valid workspace doctor assignment (NULL for non-doctor roles)
  IF v_first_cloned_pat IS NOT NULL AND p_role IN ('doctor', 'receptionist', 'nurse', 'patient') THEN
    INSERT INTO public.patient_queue (
      patient_id, patient_name, doctor_id, workspace_id, priority, reason, visit_type, status, queue_number
    )
    VALUES (
      v_first_cloned_pat,
      v_first_cloned_name,
      CASE WHEN p_role = 'doctor' THEN p_user.id ELSE NULL END,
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
    v_session_id, p_session_token_hash, v_ws_id, p_user.id, p_user.auth_user_id,
    p_role, 'active', v_now, v_now, v_idle, v_expires, p_auth_session_id,
    CASE WHEN p_role = 'patient' THEN v_first_cloned_pat ELSE NULL END
  );

  RETURN jsonb_build_object(
    'sessionId', v_session_id,
    'workspaceId', v_ws_id,
    'patientId', CASE WHEN p_role = 'patient' THEN v_first_cloned_pat ELSE NULL END,
    'expiresAt', v_expires,
    'idleExpiresAt', v_idle
  );
END;
$$;

REVOKE ALL ON FUNCTION private._create_demo_sandbox(public.users, text, text, text, integer, integer) FROM PUBLIC, anon, authenticated;

-- 6. Race-safe, mandatory Auth-session-bound provision_demo_session
DROP FUNCTION IF EXISTS public.provision_demo_session(uuid, uuid, text, text, integer, integer, text);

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
  v_now timestamptz := now();
  v_old record;
BEGIN
  IF p_session_token_hash IS NULL OR length(trim(p_session_token_hash)) < 32 THEN
    RAISE EXCEPTION 'INVALID_DEMO_TOKEN';
  END IF;

  IF p_auth_session_id IS NULL OR length(trim(p_auth_session_id)) = 0 THEN
    RAISE EXCEPTION 'AUTH_SESSION_REQUIRED';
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

  IF NOT EXISTS (
    SELECT 1
      FROM auth.sessions s
     WHERE s.id::text = p_auth_session_id
       AND s.user_id = p_owner_auth_user_id
  ) THEN
    RAISE EXCEPTION 'AUTH_SESSION_INVALID';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('demo-prov:' || v_user.id::text || ':' || p_auth_session_id, 0));

  FOR v_old IN
    SELECT id, workspace_id
      FROM public.demo_sessions
     WHERE owner_user_id = v_user.id
       AND auth_session_id = p_auth_session_id
       AND status = 'active'
     FOR UPDATE
  LOOP
    UPDATE public.demo_sessions
       SET status = 'retired',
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

  RETURN private._create_demo_sandbox(
    v_user, p_role, p_session_token_hash, p_auth_session_id, p_ttl_minutes, p_idle_minutes
  );
END;
$$;

-- 7. Strict touch_demo_session requiring matching auth_session_id + active auth.sessions row
DROP FUNCTION IF EXISTS public.touch_demo_session(uuid, uuid, text);

CREATE OR REPLACE FUNCTION public.touch_demo_session(
  p_session_id uuid,
  p_owner_user_id uuid,
  p_token_hash text,
  p_auth_session_id text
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
  IF p_auth_session_id IS NULL OR length(trim(p_auth_session_id)) = 0 THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'AUTH_SESSION_REQUIRED');
  END IF;

  SELECT * INTO v_s
    FROM public.demo_sessions
   WHERE id = p_session_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'NOT_FOUND');
  END IF;

  IF v_s.owner_user_id IS DISTINCT FROM p_owner_user_id
     OR v_s.session_token_hash IS DISTINCT FROM p_token_hash
     OR v_s.auth_session_id IS DISTINCT FROM p_auth_session_id THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'OWNERSHIP_MISMATCH');
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM auth.sessions s
     WHERE s.id::text = p_auth_session_id
       AND s.user_id = v_s.owner_auth_user_id
  ) THEN
    RETURN jsonb_build_object('valid', false, 'reason', 'AUTH_SESSION_INVALID');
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
    'patientId', v_s.patient_id,
    'expiresAt', v_s.expires_at,
    'idleExpiresAt', v_new_idle
  );
END;
$$;

-- 8. Atomic rotate_demo_session (single transaction: lock -> full active-work guard -> retire -> create)
CREATE OR REPLACE FUNCTION public.rotate_demo_session(
  p_current_session_id uuid,
  p_owner_user_id uuid,
  p_owner_auth_user_id uuid,
  p_token_hash text,
  p_auth_session_id text,
  p_new_token_hash text,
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
  v_s public.demo_sessions%ROWTYPE;
  v_now timestamptz := now();
  v_created jsonb;
BEGIN
  IF p_auth_session_id IS NULL OR length(trim(p_auth_session_id)) = 0 THEN
    RETURN jsonb_build_object('rotated', false, 'reason', 'AUTH_SESSION_REQUIRED');
  END IF;

  IF p_new_token_hash IS NULL OR length(trim(p_new_token_hash)) < 32 THEN
    RAISE EXCEPTION 'INVALID_DEMO_TOKEN';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('demo-prov:' || p_owner_user_id::text || ':' || p_auth_session_id, 0));

  SELECT * INTO v_user
    FROM public.users
   WHERE id = p_owner_user_id
     AND auth_user_id = p_owner_auth_user_id
     AND is_active = true;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('rotated', false, 'reason', 'DEMO_ACTOR_UNAVAILABLE');
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM auth.sessions s
     WHERE s.id::text = p_auth_session_id
       AND s.user_id = p_owner_auth_user_id
  ) THEN
    RETURN jsonb_build_object('rotated', false, 'reason', 'AUTH_SESSION_INVALID');
  END IF;

  SELECT * INTO v_s
    FROM public.demo_sessions
   WHERE id = p_current_session_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('rotated', false, 'reason', 'NOT_FOUND');
  END IF;

  IF v_s.owner_user_id IS DISTINCT FROM p_owner_user_id
     OR v_s.session_token_hash IS DISTINCT FROM p_token_hash
     OR v_s.auth_session_id IS DISTINCT FROM p_auth_session_id THEN
    RETURN jsonb_build_object('rotated', false, 'reason', 'OWNERSHIP_MISMATCH');
  END IF;

  IF v_s.status <> 'active' OR v_s.expires_at <= v_now OR v_s.idle_expires_at <= v_now THEN
    RETURN jsonb_build_object('rotated', false, 'reason', 'SESSION_EXPIRED');
  END IF;

  -- Active work checks (NO 5-minute bypass; preserves uncertain speech & active consultations)
  IF EXISTS (
    SELECT 1 FROM public.consultations c
     WHERE c.workspace_id = v_s.workspace_id
       AND c.status = 'active'
  ) THEN
    RETURN jsonb_build_object('rotated', false, 'conflict', true, 'reason', 'ACTIVE_CONSULTATION');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.speech_operations so
     JOIN public.consultations c ON c.id = so.consultation_id
     WHERE c.workspace_id = v_s.workspace_id
       AND so.status IN ('admitted', 'transmitting', 'responded', 'outcome_unknown')
  ) THEN
    RETURN jsonb_build_object('rotated', false, 'conflict', true, 'reason', 'ACTIVE_SPEECH_OPERATION');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.document_jobs dj
     JOIN public.documents d ON d.id = dj.document_id
     JOIN public.patients p ON p.id = d.patient_id
     WHERE p.demo_workspace_id = v_s.workspace_id
       AND dj.status IN ('queued', 'running')
  ) THEN
    RETURN jsonb_build_object('rotated', false, 'conflict', true, 'reason', 'ACTIVE_DOCUMENT_JOB');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.upload_operations uo
     JOIN public.patients p ON p.id = uo.patient_id
     WHERE p.demo_workspace_id = v_s.workspace_id
       AND uo.state IN ('reserved', 'stored', 'cleaning')
  ) THEN
    RETURN jsonb_build_object('rotated', false, 'conflict', true, 'reason', 'ACTIVE_UPLOAD_OPERATION');
  END IF;

  -- Retire old session & revoke access atomically within the same transaction
  UPDATE public.demo_sessions
     SET status = 'retired',
         retired_at = v_now
   WHERE id = v_s.id;

  UPDATE public.workspace_memberships
     SET status = 'inactive'
   WHERE workspace_id = v_s.workspace_id
     AND status = 'active';

  UPDATE public.care_relationships
     SET revoked_at = v_now
   WHERE workspace_id = v_s.workspace_id
     AND revoked_at IS NULL;

  v_created := private._create_demo_sandbox(
    v_user, v_user.role, p_new_token_hash, p_auth_session_id, p_ttl_minutes, p_idle_minutes
  );

  RETURN jsonb_build_object(
    'rotated', true,
    'conflict', false,
    'previousSessionId', v_s.id,
    'sessionId', v_created->'sessionId',
    'workspaceId', v_created->'workspaceId',
    'patientId', v_created->'patientId',
    'expiresAt', v_created->'expiresAt',
    'idleExpiresAt', v_created->'idleExpiresAt'
  );
END;
$$;

-- 9. Strict retire_demo_session verifying owner, token hash, AND auth_session_id
DROP FUNCTION IF EXISTS public.retire_demo_session(uuid, uuid);

CREATE OR REPLACE FUNCTION public.retire_demo_session(
  p_session_id uuid,
  p_owner_user_id uuid,
  p_token_hash text,
  p_auth_session_id text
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
  IF p_auth_session_id IS NULL OR length(trim(p_auth_session_id)) = 0 THEN
    RETURN jsonb_build_object('retired', false, 'reason', 'AUTH_SESSION_REQUIRED');
  END IF;

  SELECT * INTO v_s
    FROM public.demo_sessions
   WHERE id = p_session_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('retired', false, 'reason', 'NOT_FOUND');
  END IF;

  IF v_s.owner_user_id IS DISTINCT FROM p_owner_user_id
     OR v_s.session_token_hash IS DISTINCT FROM p_token_hash
     OR v_s.auth_session_id IS DISTINCT FROM p_auth_session_id THEN
    RETURN jsonb_build_object('retired', false, 'reason', 'OWNERSHIP_MISMATCH');
  END IF;

  IF v_s.status IN ('cleaned', 'cleanup_pending', 'cleanup_failed') THEN
    RETURN jsonb_build_object('retired', true, 'alreadyRetired', true, 'status', v_s.status);
  END IF;

  UPDATE public.demo_sessions
     SET status = CASE WHEN status = 'active' THEN 'retired' ELSE status END,
         retired_at = COALESCE(retired_at, v_now)
   WHERE id = v_s.id;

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

-- 10. Ordinary cleanup_demo_session without p_force bypass & truthful cleanup_pending state
DROP FUNCTION IF EXISTS public.cleanup_demo_session(uuid, boolean);

CREATE OR REPLACE FUNCTION public.cleanup_demo_session(
  p_session_id uuid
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
  v_pending_storage int := 0;
  v_failed_storage int := 0;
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

  IF v_s.status = 'active' AND v_s.expires_at > v_now AND v_s.idle_expires_at > v_now THEN
    RETURN jsonb_build_object('cleaned', false, 'reason', 'ACTIVE_SESSION');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.consultations c
     WHERE c.workspace_id = v_s.workspace_id
       AND c.status = 'active'
  ) THEN
    RETURN jsonb_build_object('cleaned', false, 'reason', 'ACTIVE_CONSULTATION');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.speech_operations so
     JOIN public.consultations c ON c.id = so.consultation_id
     WHERE c.workspace_id = v_s.workspace_id
       AND so.status IN ('admitted', 'transmitting', 'responded', 'outcome_unknown')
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

  IF EXISTS (
    SELECT 1 FROM public.upload_operations uo
     JOIN public.patients p ON p.id = uo.patient_id
     WHERE p.demo_workspace_id = v_s.workspace_id
       AND uo.state IN ('reserved', 'stored', 'cleaning')
  ) THEN
    RETURN jsonb_build_object('cleaned', false, 'reason', 'ACTIVE_UPLOAD_OPERATION');
  END IF;

  UPDATE public.workspace_memberships
     SET status = 'inactive'
   WHERE workspace_id = v_s.workspace_id
     AND status = 'active';

  UPDATE public.care_relationships
     SET revoked_at = v_now
   WHERE workspace_id = v_s.workspace_id
     AND revoked_at IS NULL;

  INSERT INTO public.demo_storage_cleanup_queue (session_id, workspace_id, bucket_id, object_key)
  SELECT v_s.id, v_s.workspace_id, 'clinical-documents', dv.object_key
    FROM public.document_versions dv
    JOIN public.documents d ON d.id = dv.document_id
    JOIN public.patients p ON p.id = d.patient_id
   WHERE p.demo_workspace_id = v_s.workspace_id
     AND dv.object_key ~ '^[0-9a-f-]+/[0-9a-f-]+$'
  ON CONFLICT (session_id, bucket_id, object_key) DO NOTHING;
  GET DIAGNOSTICS v_storage_queued = ROW_COUNT;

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

  SELECT count(*) FILTER (WHERE status = 'pending'),
         count(*) FILTER (WHERE status = 'failed')
    INTO v_pending_storage, v_failed_storage
    FROM public.demo_storage_cleanup_queue
   WHERE session_id = v_s.id;

  IF v_pending_storage > 0 THEN
    UPDATE public.demo_sessions
       SET status = 'cleanup_pending'
     WHERE id = v_s.id;

    RETURN jsonb_build_object(
      'cleaned', false,
      'status', 'cleanup_pending',
      'workspaceId', v_s.workspace_id,
      'storageQueued', v_storage_queued,
      'pendingStorage', v_pending_storage,
      'deletedCounts', jsonb_build_object('queue', v_queue_del, 'billingDrafts', v_bill_del, 'clinicalDrafts', v_draft_del)
    );
  ELSIF v_failed_storage > 0 THEN
    UPDATE public.demo_sessions
       SET status = 'cleanup_failed'
     WHERE id = v_s.id;

    RETURN jsonb_build_object(
      'cleaned', false,
      'status', 'cleanup_failed',
      'workspaceId', v_s.workspace_id,
      'failedStorage', v_failed_storage
    );
  END IF;

  UPDATE public.demo_sessions
     SET status = 'cleaned',
         cleaned_at = v_now
   WHERE id = v_s.id;

  RETURN jsonb_build_object(
    'cleaned', true,
    'status', 'cleaned',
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
     WHERE status IN ('active', 'expired', 'retired', 'cleanup_pending')
       AND (expires_at <= now() OR idle_expires_at <= now() OR status IN ('expired', 'retired', 'cleanup_pending'))
     ORDER BY expires_at ASC
     LIMIT v_lim
  LOOP
    v_results := v_results || jsonb_build_array(public.cleanup_demo_session(v_row.id));
  END LOOP;
  RETURN jsonb_build_object('processed', jsonb_array_length(v_results), 'results', v_results);
END;
$$;

-- 11. Concurrency-safe Storage cleanup worker claim & completion RPCs (FOR UPDATE SKIP LOCKED)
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
       AND q.object_key ~ '^[0-9a-f-]+/[0-9a-f-]+$'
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

CREATE OR REPLACE FUNCTION public.complete_demo_storage_cleanup(
  p_id uuid,
  p_claim_token uuid,
  p_outcome text,
  p_error_code text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item public.demo_storage_cleanup_queue%ROWTYPE;
  v_now timestamptz := now();
  v_next_attempts int;
  v_pending int;
  v_failed int;
BEGIN
  SELECT * INTO v_item
    FROM public.demo_storage_cleanup_queue
   WHERE id = p_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('updated', false, 'reason', 'NOT_FOUND');
  END IF;

  IF v_item.claim_token IS DISTINCT FROM p_claim_token THEN
    RETURN jsonb_build_object('updated', false, 'reason', 'STALE_CLAIM');
  END IF;

  v_next_attempts := v_item.attempts + 1;

  IF p_outcome = 'deleted' THEN
    UPDATE public.demo_storage_cleanup_queue
       SET status = 'deleted',
           attempts = v_next_attempts,
           claim_token = NULL,
           lease_until = NULL,
           error_code = NULL,
           processed_at = v_now
     WHERE id = v_item.id;
  ELSE
    UPDATE public.demo_storage_cleanup_queue
       SET status = CASE WHEN v_next_attempts >= 3 THEN 'failed' ELSE 'pending' END,
           attempts = v_next_attempts,
           claim_token = NULL,
           lease_until = NULL,
           next_retry_at = v_now + make_interval(secs => 30 * v_next_attempts),
           error_code = left(COALESCE(NULLIF(trim(p_error_code), ''), 'STORAGE_DELETE_FAILED'), 64)
     WHERE id = v_item.id;
  END IF;

  -- Update parent demo_sessions lifecycle state truthfully
  SELECT count(*) FILTER (WHERE status = 'pending'),
         count(*) FILTER (WHERE status = 'failed')
    INTO v_pending, v_failed
    FROM public.demo_storage_cleanup_queue
   WHERE session_id = v_item.session_id;

  IF v_pending = 0 AND v_failed = 0 THEN
    UPDATE public.demo_sessions
       SET status = 'cleaned',
           cleaned_at = COALESCE(cleaned_at, v_now)
     WHERE id = v_item.session_id
       AND status IN ('cleanup_pending', 'cleanup_failed');
  ELSIF v_pending = 0 AND v_failed > 0 THEN
    UPDATE public.demo_sessions
       SET status = 'cleanup_failed'
     WHERE id = v_item.session_id
       AND status = 'cleanup_pending';
  END IF;

  RETURN jsonb_build_object('updated', true, 'sessionId', v_item.session_id, 'pending', v_pending, 'failed', v_failed);
END;
$$;

REVOKE ALL ON FUNCTION public.provision_demo_session(uuid, uuid, text, text, integer, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provision_demo_session(uuid, uuid, text, text, integer, integer, text) TO service_role;

REVOKE ALL ON FUNCTION public.touch_demo_session(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.touch_demo_session(uuid, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.rotate_demo_session(uuid, uuid, uuid, text, text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rotate_demo_session(uuid, uuid, uuid, text, text, text, integer, integer) TO service_role;

REVOKE ALL ON FUNCTION public.retire_demo_session(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.retire_demo_session(uuid, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.cleanup_demo_session(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_demo_session(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.cleanup_expired_demo_sessions(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_demo_sessions(integer) TO service_role;

REVOKE ALL ON FUNCTION public.claim_demo_storage_cleanup(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_demo_storage_cleanup(text, integer) TO service_role;

REVOKE ALL ON FUNCTION public.complete_demo_storage_cleanup(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_demo_storage_cleanup(uuid, uuid, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
