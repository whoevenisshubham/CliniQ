-- M6: Transactional consultation initialization (consultation + clinical_drafts + audit_log)
BEGIN;

CREATE OR REPLACE FUNCTION public.create_consultation_atomic(
  p_patient_id uuid,
  p_doctor_id uuid,
  p_workspace_id uuid,
  p_consultation_type text,
  p_chief_complaint text,
  p_mode text,
  p_actor_id uuid,
  p_actor_role text,
  p_snapshot jsonb,
  p_audit_id uuid,
  p_audit_hash text,
  p_previous_hash text,
  p_started_at timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_consultation public.consultations%ROWTYPE;
BEGIN
  INSERT INTO public.consultations (
    patient_id,
    doctor_id,
    workspace_id,
    consultation_type,
    chief_complaint,
    mode,
    status,
    started_at,
    consent_recorded,
    revision
  )
  VALUES (
    p_patient_id,
    p_doctor_id,
    p_workspace_id,
    COALESCE(NULLIF(p_consultation_type, ''), 'general'),
    COALESCE(p_chief_complaint, ''),
    COALESCE(NULLIF(p_mode, ''), 'in-person'),
    'active',
    COALESCE(p_started_at, now()),
    false,
    0
  )
  RETURNING * INTO v_consultation;

  INSERT INTO public.clinical_drafts (
    consultation_id,
    revision,
    snapshot,
    provenance,
    updated_by
  )
  VALUES (
    v_consultation.id,
    0,
    p_snapshot,
    '{}'::jsonb,
    p_actor_id
  );

  INSERT INTO public.audit_log (
    id,
    consultation_id,
    event_type,
    actor_id,
    actor_role,
    payload,
    timestamp,
    hash,
    previous_hash,
    workspace_id,
    sequence_no,
    event_version
  )
  VALUES (
    COALESCE(p_audit_id, gen_random_uuid()),
    v_consultation.id,
    'encounter_created',
    p_actor_id,
    p_actor_role,
    jsonb_build_object('consultationType', COALESCE(NULLIF(p_consultation_type, ''), 'general')),
    COALESCE(p_started_at, now()),
    p_audit_hash,
    p_previous_hash,
    p_workspace_id,
    1,
    1
  );

  RETURN to_jsonb(v_consultation);
END;
$$;

REVOKE ALL ON FUNCTION public.create_consultation_atomic(
  uuid, uuid, uuid, text, text, text, uuid, text, jsonb, uuid, text, text, timestamptz
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_consultation_atomic(
  uuid, uuid, uuid, text, text, text, uuid, text, jsonb, uuid, text, text, timestamptz
) TO service_role;

COMMIT;
