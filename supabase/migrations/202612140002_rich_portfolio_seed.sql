BEGIN;

-- Deterministic synthetic portfolio dataset (idempotent; restricted to is_demo = true).
-- Never overwrites real non-demo records.

DO $$
DECLARE
  ws_id uuid := '10000000-0000-4000-8000-000000000001';
  u_doc1 uuid := '10000000-0000-4000-8000-000000000101';
  u_doc2 uuid := '10000000-0000-4000-8000-000000000102';
  u_rec  uuid := '10000000-0000-4000-8000-000000000103';
  u_adm  uuid := '10000000-0000-4000-8000-000000000104';
  u_res  uuid := '10000000-0000-4000-8000-000000000105';

  u_p1 uuid := '10000000-0000-4000-8000-000000000201';
  u_p2 uuid := '10000000-0000-4000-8000-000000000202';
  u_p3 uuid := '10000000-0000-4000-8000-000000000203';
  u_p4 uuid := '10000000-0000-4000-8000-000000000204';
  u_p5 uuid := '10000000-0000-4000-8000-000000000205';
  u_p6 uuid := '10000000-0000-4000-8000-000000000206';

  p1 uuid := '20000000-0000-4000-8000-000000000001';
  p2 uuid := '20000000-0000-4000-8000-000000000002';
  p3 uuid := '20000000-0000-4000-8000-000000000003';
  p4 uuid := '20000000-0000-4000-8000-000000000004';
  p5 uuid := '20000000-0000-4000-8000-000000000005';
  p6 uuid := '20000000-0000-4000-8000-000000000006';

  -- Historical completed consultations (Priya Sharma multi-visit trajectory + Ramesh Patel)
  c_h1 uuid := '30000000-0000-4000-8000-000000000001';
  c_h2 uuid := '30000000-0000-4000-8000-000000000002';
  c_h3 uuid := '30000000-0000-4000-8000-000000000003';
  c_h4 uuid := '30000000-0000-4000-8000-000000000004';
  -- Active consultations ready for STT/SSE demo
  c_a1 uuid := '30000000-0000-4000-8000-000000000011';
  c_a2 uuid := '30000000-0000-4000-8000-000000000012';

  ev1 uuid := '40000000-0000-4000-8000-000000000001';
  ev2 uuid := '40000000-0000-4000-8000-000000000002';
  ev3 uuid := '40000000-0000-4000-8000-000000000003';
  ev4 uuid := '40000000-0000-4000-8000-000000000004';

  med1 uuid := '50000000-0000-4000-8000-000000000001';
  med2 uuid := '50000000-0000-4000-8000-000000000002';
  med3 uuid := '50000000-0000-4000-8000-000000000003';
  med4 uuid := '50000000-0000-4000-8000-000000000004';

  rx1 uuid := '51000000-0000-4000-8000-000000000001';
  rx2 uuid := '51000000-0000-4000-8000-000000000002';
  rx3 uuid := '51000000-0000-4000-8000-000000000003';
  rx4 uuid := '51000000-0000-4000-8000-000000000004';

  sched1 uuid := '52000000-0000-4000-8000-000000000001';
  sched2 uuid := '52000000-0000-4000-8000-000000000002';

  slot1 uuid := '60000000-0000-4000-8000-000000000001';
  slot2 uuid := '60000000-0000-4000-8000-000000000002';
  slot3 uuid := '60000000-0000-4000-8000-000000000003';
  slot4 uuid := '60000000-0000-4000-8000-000000000004';

  q1 uuid := '61000000-0000-4000-8000-000000000001';
  q2 uuid := '61000000-0000-4000-8000-000000000002';
  q3 uuid := '61000000-0000-4000-8000-000000000003';
  q4 uuid := '61000000-0000-4000-8000-000000000004';

  doc1 uuid := '70000000-0000-4000-8000-000000000001';
  doc2 uuid := '70000000-0000-4000-8000-000000000002';
  dv1  uuid := '71000000-0000-4000-8000-000000000001';
  dv2  uuid := '71000000-0000-4000-8000-000000000002';

  fm_gf uuid := '80000000-0000-4000-8000-000000000001';
  fm_gm uuid := '80000000-0000-4000-8000-000000000002';
  fm_f  uuid := '80000000-0000-4000-8000-000000000003';
  fm_m  uuid := '80000000-0000-4000-8000-000000000004';
  fm_s  uuid := '80000000-0000-4000-8000-000000000005';
  fm_c  uuid := '80000000-0000-4000-8000-000000000006';

  today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  day_idx int;
BEGIN
  -- Workspace (demo-only)
  INSERT INTO public.workspaces (id, name, time_zone, is_demo)
  VALUES (ws_id, 'CliniQ+ Synthetic Clinic (Gurugram)', 'Asia/Kolkata', true)
  ON CONFLICT (id) DO NOTHING;

  -- Staff + Patient application accounts (Auth links completed by scripts/seed-rich-demo.mjs)
  INSERT INTO public.users (id, email, role, name, phone, language_pref, department, is_active, is_demo)
  VALUES
    (u_doc1, 'dr.arjun@cliniq.demo', 'doctor', 'Dr. Arjun Sharma', '+91 98110 11001', 'en', 'Internal Medicine', true, true),
    (u_doc2, 'dr.kavita@cliniq.demo', 'doctor', 'Dr. Kavita Rao', '+91 98110 11002', 'hi', 'Cardiology & Diabetology', true, true),
    (u_rec,  'reception@cliniq.demo', 'receptionist', 'Priya Nair', '+91 98110 11003', 'en', 'Front Desk', true, true),
    (u_adm,  'admin@cliniq.demo', 'admin', 'Vikram Mehta', '+91 98110 11004', 'en', 'Operations', true, true),
    (u_res,  'research@cliniq.demo', 'research', 'Dr. Meera Iyer', '+91 98110 11005', 'en', 'Clinical Epidemiology', true, true),
    (u_p1, 'priya.sharma@cliniq.demo', 'patient', 'Priya Sharma', '+91 98765 43210', 'hi', NULL, true, true),
    (u_p2, 'ramesh.patel@cliniq.demo', 'patient', 'Ramesh Patel', '+91 98765 43211', 'hinglish', NULL, true, true),
    (u_p3, 'anita.verma@cliniq.demo', 'patient', 'Anita Verma', '+91 98765 43212', 'en', NULL, true, true),
    (u_p4, 'suresh.kumar@cliniq.demo', 'patient', 'Suresh Kumar', '+91 98765 43213', 'hi', NULL, true, true),
    (u_p5, 'meera.singh@cliniq.demo', 'patient', 'Meera Singh', '+91 98765 43214', 'en', NULL, true, true),
    (u_p6, 'vikram.malhotra@cliniq.demo', 'patient', 'Vikram Malhotra', '+91 98765 43215', 'en', NULL, true, true)
  ON CONFLICT (email) DO NOTHING;

  -- Workspace memberships
  INSERT INTO public.workspace_memberships (workspace_id, user_id, role, status)
  VALUES
    (ws_id, u_doc1, 'doctor', 'active'),
    (ws_id, u_doc2, 'doctor', 'active'),
    (ws_id, u_rec,  'receptionist', 'active'),
    (ws_id, u_adm,  'admin', 'active'),
    (ws_id, u_res,  'research', 'active')
  ON CONFLICT (workspace_id, user_id) DO NOTHING;

  -- Patients (synthetic demographics)
  INSERT INTO public.patients (id, user_id, name, dob, gender, blood_group, allergies, chronic_conditions, phone, address, emergency_contact, is_demo)
  VALUES
    (p1, u_p1, 'Priya Sharma', '1984-04-12', 'F', 'B+', ARRAY['Penicillin'], ARRAY['Type 2 Diabetes', 'Essential Hypertension'], '+91 98765 43210', 'Sector 45, Gurugram (Synthetic)', 'Rohit Sharma +91 98765 00001', true),
    (p2, u_p2, 'Ramesh Patel', '1967-09-03', 'M', 'O+', ARRAY['Sulfa drugs'], ARRAY['Coronary Artery Disease', 'Dyslipidemia'], '+91 98765 43211', 'DLF Phase 3, Gurugram (Synthetic)', 'Kiran Patel +91 98765 00002', true),
    (p3, u_p3, 'Anita Verma', '1992-11-18', 'F', 'A+', ARRAY[]::text[], ARRAY['Bronchial Asthma'], '+91 98765 43212', 'Sohna Road, Gurugram (Synthetic)', 'Sonia Verma +91 98765 00003', true),
    (p4, u_p4, 'Suresh Kumar', '1978-02-25', 'M', 'AB+', ARRAY['NSAID'], ARRAY['Chronic Kidney Disease Stage 2', 'Hypertension'], '+91 98765 43213', 'Palam Vihar, Gurugram (Synthetic)', 'Ritu Kumar +91 98765 00004', true),
    (p5, u_p5, 'Meera Singh', '1999-07-30', 'F', 'O-', ARRAY[]::text[], ARRAY['Hypothyroidism'], '+91 98765 43214', 'Cyber City, Gurugram (Synthetic)', 'Ajay Singh +91 98765 00005', true),
    (p6, u_p6, 'Vikram Malhotra', '1959-12-09', 'M', 'A-', ARRAY['Aspirin'], ARRAY['Atrial Fibrillation', 'Type 2 Diabetes'], '+91 98765 43215', 'Golf Course Road, Gurugram (Synthetic)', 'Neha Malhotra +91 98765 00006', true)
  ON CONFLICT (id) DO NOTHING;

  -- Care relationships (clinical + intake)
  INSERT INTO public.care_relationships (patient_id, workspace_id, provider_id, scope, granted_by)
  VALUES
    (p1, ws_id, u_doc1, 'clinical', u_p1),
    (p1, ws_id, u_doc2, 'clinical', u_p1),
    (p1, ws_id, u_rec,  'intake',   u_p1),
    (p2, ws_id, u_doc1, 'clinical', u_p2),
    (p2, ws_id, u_rec,  'intake',   u_p2),
    (p3, ws_id, u_doc2, 'clinical', u_p3),
    (p3, ws_id, u_rec,  'intake',   u_p3),
    (p4, ws_id, u_doc1, 'clinical', u_p4),
    (p4, ws_id, u_rec,  'intake',   u_p4),
    (p5, ws_id, u_doc2, 'clinical', u_p5),
    (p5, ws_id, u_rec,  'intake',   u_p5),
    (p6, ws_id, u_doc1, 'clinical', u_p6),
    (p6, ws_id, u_rec,  'intake',   u_p6)
  ON CONFLICT DO NOTHING;

  -- Consultations (3 historical approved for Priya showing BP/HbA1c improvement + 1 for Ramesh + 2 active)
  INSERT INTO public.consultations (id, doctor_id, patient_id, workspace_id, started_at, ended_at, status, consultation_type, chief_complaint, consent_recorded, consent_timestamp, mode, revision, finalized_revision, is_demo)
  VALUES
    (c_h1, u_doc1, p1, ws_id, now() - interval '90 days', now() - interval '90 days' + interval '20 minutes', 'completed', 'general', 'Fatigue, polyuria, elevated fasting glucose', true, now() - interval '90 days', 'in-person', 3, 2, true),
    (c_h2, u_doc1, p1, ws_id, now() - interval '45 days', now() - interval '45 days' + interval '18 minutes', 'completed', 'followup', 'Diabetes and BP follow-up', true, now() - interval '45 days', 'in-person', 3, 2, true),
    (c_h3, u_doc1, p1, ws_id, now() - interval '14 days', now() - interval '14 days' + interval '15 minutes', 'completed', 'followup', 'Routine glycemic & blood pressure review', true, now() - interval '14 days', 'in-person', 3, 2, true),
    (c_h4, u_doc1, p2, ws_id, now() - interval '10 days', now() - interval '10 days' + interval '22 minutes', 'completed', 'general', 'Exertional chest tightness and lipid review', true, now() - interval '10 days', 'in-person', 3, 2, true),
    (c_a1, u_doc1, p1, ws_id, now() - interval '15 minutes', NULL, 'active', 'followup', 'Morning dizziness check and refill review', true, now() - interval '15 minutes', 'in-person', 1, NULL, true),
    (c_a2, u_doc1, p6, ws_id, now() - interval '10 minutes', NULL, 'active', 'general', 'Palpitations and anticoagulation review', true, now() - interval '10 minutes', 'in-person', 1, NULL, true)
  ON CONFLICT (id) DO NOTHING;

  -- Clinical drafts (strict 8-key snapshot + new intelligence columns)
  INSERT INTO public.clinical_drafts (consultation_id, revision, snapshot, provenance, updated_by, icd_codes, vernacular_summary, follow_up_due_at)
  VALUES
    (c_h1, 2, jsonb_build_object(
      'chief_complaint', 'Fatigue, increased thirst, and morning headache for 3 weeks',
      'physical_examination', 'Alert, mild pedal edema absent, chest clear',
      'symptoms', jsonb_build_array('Fatigue', 'Polyuria', 'Polydipsia'),
      'diagnosis', jsonb_build_array('Type 2 diabetes mellitus without complications', 'Essential hypertension'),
      'medications', jsonb_build_array(
        jsonb_build_object('id', med1, 'name', 'Metformin', 'dose', '500 mg', 'frequency', 'Twice daily after meals', 'duration', '30 days', 'route', 'Oral', 'instructions', 'Take after breakfast and dinner', 'unknownFields', jsonb_build_array()),
        jsonb_build_object('id', med2, 'name', 'Telmisartan', 'dose', '40 mg', 'frequency', 'Once daily morning', 'duration', '30 days', 'route', 'Oral', 'instructions', 'Monitor home BP', 'unknownFields', jsonb_build_array())
      ),
      'lab_tests_ordered', jsonb_build_array('HbA1c', 'Fasting Lipid Profile', 'Serum Creatinine'),
      'vitals', jsonb_build_array(
        jsonb_build_object('name', 'bp_systolic', 'value', 154, 'unit', 'mmHg', 'observedAt', to_char((now() - interval '90 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
        jsonb_build_object('name', 'bp_diastolic', 'value', 96, 'unit', 'mmHg', 'observedAt', to_char((now() - interval '90 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
        jsonb_build_object('name', 'hba1c', 'value', 9.2, 'unit', '%', 'observedAt', to_char((now() - interval '90 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
      ),
      'clinical_summary', 'Newly uncontrolled Type 2 Diabetes and Stage 2 Hypertension; started Metformin and Telmisartan with lifestyle guidance.'
    ), '{}'::jsonb, u_doc1, '[{"code":"E11.9","description":"Type 2 diabetes mellitus without complications","confidence":0.95},{"code":"I10","description":"Essential (primary) hypertension","confidence":0.94}]'::jsonb, NULL, now() - interval '45 days'),
    (c_h2, 2, jsonb_build_object(
      'chief_complaint', 'Follow-up for blood pressure and glycemic control',
      'physical_examination', 'Well-appearing, cardiovascular exam normal',
      'symptoms', jsonb_build_array('Occasional mild dizziness'),
      'diagnosis', jsonb_build_array('Type 2 diabetes mellitus without complications', 'Essential hypertension'),
      'medications', jsonb_build_array(
        jsonb_build_object('id', med1, 'name', 'Metformin', 'dose', '500 mg', 'frequency', 'Twice daily after meals', 'duration', '30 days', 'route', 'Oral', 'instructions', 'Continue same dose', 'unknownFields', jsonb_build_array()),
        jsonb_build_object('id', med2, 'name', 'Telmisartan', 'dose', '40 mg', 'frequency', 'Once daily morning', 'duration', '30 days', 'route', 'Oral', 'instructions', 'Continue morning dose', 'unknownFields', jsonb_build_array())
      ),
      'lab_tests_ordered', jsonb_build_array('Repeat HbA1c'),
      'vitals', jsonb_build_array(
        jsonb_build_object('name', 'bp_systolic', 'value', 144, 'unit', 'mmHg', 'observedAt', to_char((now() - interval '45 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
        jsonb_build_object('name', 'bp_diastolic', 'value', 90, 'unit', 'mmHg', 'observedAt', to_char((now() - interval '45 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
        jsonb_build_object('name', 'hba1c', 'value', 8.3, 'unit', '%', 'observedAt', to_char((now() - interval '45 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
      ),
      'clinical_summary', 'Improving BP (144/90) and HbA1c (8.3%); tolerating medications well.'
    ), '{}'::jsonb, u_doc1, '[{"code":"E11.9","description":"Type 2 diabetes mellitus without complications","confidence":0.97},{"code":"I10","description":"Essential (primary) hypertension","confidence":0.95}]'::jsonb, NULL, now() - interval '14 days'),
    (c_h3, 2, jsonb_build_object(
      'chief_complaint', 'Routine diabetes & blood pressure check',
      'physical_examination', 'Vitals stable, peripheral pulses intact',
      'symptoms', jsonb_build_array('No chest pain', 'Energy improved'),
      'diagnosis', jsonb_build_array('Type 2 diabetes mellitus without complications', 'Essential hypertension'),
      'medications', jsonb_build_array(
        jsonb_build_object('id', med1, 'name', 'Metformin', 'dose', '500 mg', 'frequency', 'Twice daily after meals', 'duration', '30 days', 'route', 'Oral', 'instructions', 'Take after meals', 'unknownFields', jsonb_build_array()),
        jsonb_build_object('id', med2, 'name', 'Telmisartan', 'dose', '40 mg', 'frequency', 'Once daily morning', 'duration', '30 days', 'route', 'Oral', 'instructions', 'Daily morning', 'unknownFields', jsonb_build_array())
      ),
      'lab_tests_ordered', jsonb_build_array('Urine Microalbumin'),
      'vitals', jsonb_build_array(
        jsonb_build_object('name', 'bp_systolic', 'value', 138, 'unit', 'mmHg', 'observedAt', to_char((now() - interval '14 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
        jsonb_build_object('name', 'bp_diastolic', 'value', 86, 'unit', 'mmHg', 'observedAt', to_char((now() - interval '14 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
        jsonb_build_object('name', 'hba1c', 'value', 7.6, 'unit', '%', 'observedAt', to_char((now() - interval '14 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
      ),
      'clinical_summary', 'Good downward trend: BP 138/86 mmHg, HbA1c 7.6%. Maintain current regimen.'
    ), '{}'::jsonb, u_doc1, '[{"code":"E11.9","description":"Type 2 diabetes mellitus without complications","confidence":0.98},{"code":"I10","description":"Essential (primary) hypertension","confidence":0.96}]'::jsonb, '{"language":"hi","headline":"शुगर और ब्लड प्रेशर में सुधार","summary":"आपका HbA1c 9.2% से घटकर 7.6% और BP 138/86 mmHg आ गया है। दवाइयाँ नियमित जारी रखें।"}'::jsonb, now() + interval '30 days'),
    (c_h4, 2, jsonb_build_object(
      'chief_complaint', 'Intermittent exertional chest tightness and lipid review',
      'physical_examination', 'S1 S2 normal, no murmur, lungs clear',
      'symptoms', jsonb_build_array('Exertional chest tightness'),
      'diagnosis', jsonb_build_array('Chronic ischemic heart disease', 'Mixed hyperlipidemia'),
      'medications', jsonb_build_array(
        jsonb_build_object('id', med3, 'name', 'Atorvastatin', 'dose', '20 mg', 'frequency', 'Once daily at bedtime', 'duration', '30 days', 'route', 'Oral', 'instructions', 'Take at night', 'unknownFields', jsonb_build_array())
      ),
      'lab_tests_ordered', jsonb_build_array('ECG', 'Troponin-I', 'Lipid Panel'),
      'vitals', jsonb_build_array(
        jsonb_build_object('name', 'bp_systolic', 'value', 132, 'unit', 'mmHg', 'observedAt', to_char((now() - interval '10 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
        jsonb_build_object('name', 'bp_diastolic', 'value', 82, 'unit', 'mmHg', 'observedAt', to_char((now() - interval '10 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
      ),
      'clinical_summary', 'Stable ischemic symptoms; continue Atorvastatin 20 mg HS and monitor.'
    ), '{}'::jsonb, u_doc1, '[{"code":"I25.9","description":"Chronic ischemic heart disease, unspecified","confidence":0.91},{"code":"E78.2","description":"Mixed hyperlipidemia","confidence":0.93}]'::jsonb, NULL, now() + interval '21 days'),
    (c_a1, 1, jsonb_build_object(
      'chief_complaint', 'Mild morning dizziness and medication refill check',
      'physical_examination', NULL,
      'symptoms', jsonb_build_array('Mild dizziness'),
      'diagnosis', jsonb_build_array(),
      'medications', jsonb_build_array(),
      'lab_tests_ordered', jsonb_build_array(),
      'vitals', jsonb_build_array(
        jsonb_build_object('name', 'bp_systolic', 'value', 134, 'unit', 'mmHg', 'observedAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
        jsonb_build_object('name', 'bp_diastolic', 'value', 84, 'unit', 'mmHg', 'observedAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
      ),
      'clinical_summary', NULL
    ), '{}'::jsonb, u_doc1, '[]'::jsonb, NULL, NULL),
    (c_a2, 1, jsonb_build_object(
      'chief_complaint', 'Occasional palpitations; reviewing Warfarin and pain relief options',
      'physical_examination', NULL,
      'symptoms', jsonb_build_array('Palpitations'),
      'diagnosis', jsonb_build_array('Atrial fibrillation'),
      'medications', jsonb_build_array(
        jsonb_build_object('id', med4, 'name', 'Warfarin', 'dose', '5 mg', 'frequency', 'Once daily evening', 'duration', '30 days', 'route', 'Oral', 'instructions', 'Check INR every 2 weeks', 'unknownFields', jsonb_build_array())
      ),
      'lab_tests_ordered', jsonb_build_array('PT/INR'),
      'vitals', jsonb_build_array(
        jsonb_build_object('name', 'heart_rate', 'value', 88, 'unit', 'bpm', 'observedAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
      ),
      'clinical_summary', NULL
    ), '{}'::jsonb, u_doc1, '[{"code":"I48.91","description":"Unspecified atrial fibrillation","confidence":0.92}]'::jsonb, NULL, NULL)
  ON CONFLICT (consultation_id) DO NOTHING;

  -- Starter segments for active encounter c_a1
  INSERT INTO public.clinical_segments (id, consultation_id, sequence, text, speaker, language, source_type, created_by)
  VALUES
    ('31000000-0000-4000-8000-000000000001', c_a1, 0, 'Doctor, subah uthne par halka chakkar aa raha hai pichle 3 din se, lekin bukhar nahi hai.', 'patient', 'Hinglish', 'typed', u_doc1),
    ('31000000-0000-4000-8000-000000000002', c_a1, 1, 'BP today is 134/84 mmHg. Continue Metformin 500 mg twice daily after meals and check fasting glucose tomorrow.', 'clinician', 'en', 'typed', u_doc1)
  ON CONFLICT (id) DO NOTHING;

  -- Immutable approved EMR versions (BEFORE INSERT trigger trg_emr_version_prepare_seal sets verification_hash & audit_chain_prev)
  INSERT INTO public.emr_versions (id, consultation_id, version_no, snapshot, field_provenance, reviewed_by, reviewed_at, source_revision, content_sha256, acknowledgements)
  SELECT ev1, c_h1, 1, snapshot, provenance, u_doc1, now() - interval '90 days', 2, encode(extensions.digest(convert_to(snapshot::text, 'UTF8'), 'sha256'), 'hex'), '{}'::jsonb
  FROM public.clinical_drafts WHERE consultation_id = c_h1
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.emr_versions (id, consultation_id, version_no, snapshot, field_provenance, reviewed_by, reviewed_at, source_revision, content_sha256, acknowledgements)
  SELECT ev2, c_h2, 1, snapshot, provenance, u_doc1, now() - interval '45 days', 2, encode(extensions.digest(convert_to(snapshot::text, 'UTF8'), 'sha256'), 'hex'), '{}'::jsonb
  FROM public.clinical_drafts WHERE consultation_id = c_h2
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.emr_versions (id, consultation_id, version_no, snapshot, field_provenance, reviewed_by, reviewed_at, source_revision, content_sha256, acknowledgements)
  SELECT ev3, c_h3, 1, snapshot, provenance, u_doc1, now() - interval '14 days', 2, encode(extensions.digest(convert_to(snapshot::text, 'UTF8'), 'sha256'), 'hex'), '{}'::jsonb
  FROM public.clinical_drafts WHERE consultation_id = c_h3
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.emr_versions (id, consultation_id, version_no, snapshot, field_provenance, reviewed_by, reviewed_at, source_revision, content_sha256, acknowledgements)
  SELECT ev4, c_h4, 1, snapshot, provenance, u_doc1, now() - interval '10 days', 2, encode(extensions.digest(convert_to(snapshot::text, 'UTF8'), 'sha256'), 'hex'), '{}'::jsonb
  FROM public.clinical_drafts WHERE consultation_id = c_h4
  ON CONFLICT (id) DO NOTHING;

  -- Prescriptions linked to approved versions
  INSERT INTO public.prescriptions (id, consultation_id, patient_id, doctor_id, approved_emr_version_id, medication_item_id, medication_name, dosage, frequency, duration, route, instructions, unknown_fields, brand_name, brand_price, generic_name, generic_price, jan_aushadhi_available, jan_aushadhi_price, jan_aushadhi_store, monthly_savings, status, prescribed_at)
  VALUES
    (rx1, c_h3, p1, u_doc1, ev3, med1, 'Metformin', '500 mg', 'Twice daily after meals', '30 days', 'Oral', 'Take after breakfast and dinner', '[]'::jsonb, 'Glycomet 500 SR', 98.00, 'Metformin Hydrochloride 500 mg', 22.00, true, 16.00, 'PM Janaushadhi Kendra - Sector 45', 82.00, 'active', now() - interval '14 days'),
    (rx2, c_h3, p1, u_doc1, ev3, med2, 'Telmisartan', '40 mg', 'Once daily morning', '30 days', 'Oral', 'Take every morning', '[]'::jsonb, 'Telma 40', 185.00, 'Telmisartan 40 mg', 42.00, true, 24.00, 'PM Janaushadhi Kendra - Sector 45', 161.00, 'active', now() - interval '14 days'),
    (rx3, c_h4, p2, u_doc1, ev4, med3, 'Atorvastatin', '20 mg', 'Once daily at bedtime', '30 days', 'Oral', 'Take at night', '[]'::jsonb, 'Atorva 20', 210.00, 'Atorvastatin 20 mg', 45.00, true, 28.00, 'PM Janaushadhi Kendra - DLF Phase 3', 182.00, 'active', now() - interval '10 days')
  ON CONFLICT (id) DO NOTHING;

  -- Medication schedules & 14-day adherence events
  INSERT INTO public.medication_schedules (id, patient_id, prescription_id, local_times, time_zone, starts_on, ends_on, enabled, created_by, materialized_through)
  VALUES
    (sched1, p1, rx1, ARRAY['08:00', '20:00'], 'Asia/Kolkata', today_ist - 14, today_ist + 30, true, u_p1, today_ist),
    (sched2, p1, rx2, ARRAY['08:00'], 'Asia/Kolkata', today_ist - 14, today_ist + 30, true, u_p1, today_ist)
  ON CONFLICT (id) DO NOTHING;

  FOR day_idx IN 1..14 LOOP
    INSERT INTO public.adherence_events (patient_id, prescription_id, schedule_id, scheduled_at, status, reported_by)
    VALUES
      (p1, rx1, sched1, ((today_ist - day_idx)::timestamp + time '08:00') AT TIME ZONE 'Asia/Kolkata', CASE WHEN day_idx IN (4, 11) THEN 'missed' ELSE 'taken' END, u_p1),
      (p1, rx2, sched2, ((today_ist - day_idx)::timestamp + time '08:00') AT TIME ZONE 'Asia/Kolkata', CASE WHEN day_idx = 9 THEN 'missed' ELSE 'taken' END, u_p1)
    ON CONFLICT (prescription_id, scheduled_at) DO NOTHING;
  END LOOP;

  -- 4-generation family tree for Priya Sharma (ordered parent -> child for trigger check_family_parent)
  INSERT INTO public.family_members (id, patient_id, name, relation, age, gender, conditions, deceased, is_patient, parent_id, generation)
  VALUES
    (fm_gf, p1, 'Raghavendra Sharma', 'Paternal Grandfather', 81, 'M', ARRAY['Type 2 Diabetes', 'Coronary Artery Disease'], true, false, NULL, 0),
    (fm_gm, p1, 'Kamala Sharma', 'Paternal Grandmother', 78, 'F', ARRAY['Essential Hypertension'], false, false, NULL, 0)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.family_members (id, patient_id, name, relation, age, gender, conditions, deceased, is_patient, parent_id, generation)
  VALUES
    (fm_f, p1, 'Mahesh Sharma', 'Father', 68, 'M', ARRAY['Type 2 Diabetes', 'Hypertension'], false, false, fm_gf, 1),
    (fm_m, p1, 'Sunita Sharma', 'Mother', 64, 'F', ARRAY['Hypothyroidism'], false, false, fm_gm, 1)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.family_members (id, patient_id, name, relation, age, gender, conditions, deceased, is_patient, parent_id, generation)
  VALUES
    (fm_s, p1, 'Priya Sharma', 'Self', 42, 'F', ARRAY['Type 2 Diabetes', 'Essential Hypertension'], false, true, fm_f, 2)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.family_members (id, patient_id, name, relation, age, gender, conditions, deceased, is_patient, parent_id, generation)
  VALUES
    (fm_c, p1, 'Aarav Sharma', 'Son', 14, 'M', ARRAY[]::text[], false, false, fm_s, 3)
  ON CONFLICT (id) DO NOTHING;

  -- Availability slots (future relative to now()) & confirmed appointments
  INSERT INTO public.availability_slots (id, workspace_id, provider_id, starts_at, ends_at, time_zone, status, synthetic)
  VALUES
    (slot1, ws_id, u_doc1, date_trunc('hour', now() + interval '1 day'), date_trunc('hour', now() + interval '1 day') + interval '30 minutes', 'Asia/Kolkata', 'open', true),
    (slot2, ws_id, u_doc1, date_trunc('hour', now() + interval '1 day') + interval '1 hour', date_trunc('hour', now() + interval '1 day') + interval '90 minutes', 'Asia/Kolkata', 'open', true),
    (slot3, ws_id, u_doc2, date_trunc('hour', now() + interval '2 days'), date_trunc('hour', now() + interval '2 days') + interval '30 minutes', 'Asia/Kolkata', 'open', true),
    (slot4, ws_id, u_doc2, date_trunc('hour', now() + interval '2 days') + interval '1 hour', date_trunc('hour', now() + interval '2 days') + interval '90 minutes', 'Asia/Kolkata', 'open', true)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.appointments (id, patient_id, doctor_id, workspace_id, slot_id, starts_at, ends_at, time_zone, date, time_slot, type, mode, reason, status)
  VALUES
    ('62000000-0000-4000-8000-000000000001', p1, u_doc1, ws_id, slot1, date_trunc('hour', now() + interval '1 day'), date_trunc('hour', now() + interval '1 day') + interval '30 minutes', 'Asia/Kolkata', (now() + interval '1 day')::date, '10:00', 'followup', 'in-person', 'Glycemic trend & renal microalbumin review', 'confirmed'),
    ('62000000-0000-4000-8000-000000000002', p3, u_doc2, ws_id, slot3, date_trunc('hour', now() + interval '2 days'), date_trunc('hour', now() + interval '2 days') + interval '30 minutes', 'Asia/Kolkata', (now() + interval '2 days')::date, '11:30', 'general', 'teleconsult', 'Asthma inhaler step-down check', 'confirmed')
  ON CONFLICT (id) DO NOTHING;

  -- Active Today Queue & intake vital provenance
  INSERT INTO public.patient_queue (id, patient_id, patient_name, doctor_id, doctor_name, patient_ref, doctor_ref, workspace_id, service_date, queue_number, status, priority, consultation_ref, consultation_id, reason, visit_type, registered_by, vitals_recorded)
  VALUES
    (q1, p1::text, 'Priya Sharma', u_doc1::text, 'Dr. Arjun Sharma', p1, u_doc1, ws_id, today_ist, 1, 'in-consultation', 'normal', c_a1, c_a1::text, 'Morning dizziness & refill check', 'appointment', u_rec::text, '{"systolic":{"value":134,"unit":"mmHg"},"diastolic":{"value":84,"unit":"mmHg"},"pulse":{"value":76,"unit":"bpm"},"temperature":{"value":36.8,"unit":"°C"},"spo2":{"value":98,"unit":"%"}}'::jsonb),
    (q2, p6::text, 'Vikram Malhotra', u_doc1::text, 'Dr. Arjun Sharma', p6, u_doc1, ws_id, today_ist, 2, 'in-consultation', 'urgent', c_a2, c_a2::text, 'Palpitations & Warfarin INR check', 'walk-in', u_rec::text, '{"systolic":{"value":146,"unit":"mmHg"},"diastolic":{"value":90,"unit":"mmHg"},"pulse":{"value":96,"unit":"bpm"},"spo2":{"value":96,"unit":"%"}}'::jsonb),
    (q3, p4::text, 'Suresh Kumar', u_doc1::text, 'Dr. Arjun Sharma', p4, u_doc1, ws_id, today_ist, 3, 'waiting', 'urgent', NULL, NULL, 'Flank discomfort & BP check', 'walk-in', u_rec::text, '{"systolic":{"value":152,"unit":"mmHg"},"diastolic":{"value":94,"unit":"mmHg"},"pulse":{"value":84,"unit":"bpm"},"spo2":{"value":97,"unit":"%"}}'::jsonb),
    (q4, p5::text, 'Meera Singh', u_doc2::text, 'Dr. Kavita Rao', p5, u_doc2, ws_id, today_ist, 1, 'waiting', 'normal', NULL, NULL, 'TSH report review', 'appointment', u_rec::text, '{"systolic":{"value":118,"unit":"mmHg"},"diastolic":{"value":76,"unit":"mmHg"},"pulse":{"value":72,"unit":"bpm"},"spo2":{"value":99,"unit":"%"}}'::jsonb)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.queue_vital_events (queue_id, actor_id, observed_at, revision, measurements)
  VALUES
    (q1, u_rec, now() - interval '20 minutes', 1, '{"systolic":{"value":134,"unit":"mmHg"},"diastolic":{"value":84,"unit":"mmHg"},"pulse":{"value":76,"unit":"bpm"},"temperature":{"value":36.8,"unit":"°C"},"spo2":{"value":98,"unit":"%"}}'::jsonb),
    (q3, u_rec, now() - interval '10 minutes', 1, '{"systolic":{"value":152,"unit":"mmHg"},"diastolic":{"value":94,"unit":"mmHg"},"pulse":{"value":84,"unit":"bpm"},"spo2":{"value":97,"unit":"%"}}'::jsonb)
  ON CONFLICT (queue_id, revision) DO NOTHING;

  -- Safety Alerts (for SafetyAlertsClient & consultation demo)
  INSERT INTO public.safety_alerts (id, consultation_id, alert_type, severity, title, description, drug_a, drug_b, mechanism, alternatives, acknowledged)
  VALUES
    ('63000000-0000-4000-8000-000000000001', c_a2, 'drug_interaction', 'critical', 'Warfarin + Aspirin Bleeding Risk', 'Patient has recorded Aspirin allergy and active Warfarin therapy; combined NSAID/antiplatelet exposure elevates GI and intracranial bleed risk.', 'Warfarin', 'Aspirin', 'Additive anticoagulant and antiplatelet inhibition', ARRAY['Acetaminophen (Paracetamol) for analgesia'], false),
    ('63000000-0000-4000-8000-000000000002', c_a1, 'allergy', 'high', 'Penicillin / Beta-Lactam Allergy Guard', 'Patient record lists Penicillin allergy; avoid Amoxicillin, Ampicillin, and cross-reactive beta-lactams.', 'Penicillin', 'Amoxicillin', 'Beta-lactam IgE hypersensitivity cross-reactivity', ARRAY['Azithromycin', 'Doxycycline (if clinically indicated)'], false)
  ON CONFLICT (id) DO NOTHING;

  -- Documents + Document Versions + Document Chunks (for Hybrid RAG & PDF Preview)
  SET CONSTRAINTS public.documents_current_version_fk DEFERRED;
  INSERT INTO public.documents (id, patient_id, created_by, title, kind, status, current_version_id, revision)
  VALUES
    (doc1, p1, u_p1, 'Thyrocare Comprehensive Metabolic & HbA1c Report', 'lab_report', 'ready', dv1, 1),
    (doc2, p2, u_p2, 'Cardiology Lipid & Echo Baseline Summary', 'clinical_summary', 'ready', dv2, 1)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.document_versions (id, document_id, version_no, object_key, mime, byte_size, sha256, extraction_status, page_count, parser_version, source_class)
  VALUES
    (dv1, doc1, 1, 'demo/priya-sharma/hba1c-metabolic-2026.txt', 'text/plain', 512, repeat('a', 64), 'text_ready', 1, 'local-text-v1', 'original'),
    (dv2, doc2, 1, 'demo/ramesh-patel/cardiology-lipid-2026.txt', 'text/plain', 480, repeat('b', 64), 'text_ready', 1, 'local-text-v1', 'original')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.document_grants (document_id, provider_id, workspace_id, granted_by)
  VALUES
    (doc1, u_doc1, ws_id, u_p1),
    (doc2, u_doc1, ws_id, u_p2)
  ON CONFLICT DO NOTHING;

  INSERT INTO public.document_chunks (id, document_id, version_id, input_revision, ordinal, page, text, offset_start, offset_end, text_sha256, source_class)
  VALUES
    ('72000000-0000-4000-8000-000000000001', doc1, dv1, 1, 0, 1, 'Synthetic Lab Report — Priya Sharma: HbA1c 7.6% (improved from 9.2% baseline), Fasting Plasma Glucose 118 mg/dL, Serum Creatinine 0.85 mg/dL, eGFR >90 mL/min/1.73m2, Urine Microalbumin 14 mg/g.', 0, 193, repeat('c', 64), 'original'),
    ('72000000-0000-4000-8000-000000000002', doc2, dv2, 1, 0, 1, 'Synthetic Cardiology Report — Ramesh Patel: LDL Cholesterol 94 mg/dL, HDL 44 mg/dL, Triglycerides 148 mg/dL, LVEF 55% with mild concentric LVH. Continue Atorvastatin 20 mg HS.', 0, 181, repeat('d', 64), 'original')
  ON CONFLICT (id) DO NOTHING;

  -- Illustrative Tariff & Billing Drafts
  INSERT INTO public.illustrative_tariffs (workspace_id, version, effective_on, synthetic, source_revision, items)
  VALUES (
    ws_id, 'synthetic-2026-10-24-v1', '2026-10-24', true, 'seed-v1',
    '[{"id":"cons-followup","description":"Outpatient Follow-up Consultation","category":"consultation","unitPaise":50000},{"id":"lab-hba1c","description":"HbA1c Assay","category":"laboratory","unitPaise":45000},{"id":"ecg-12","description":"12-Lead ECG","category":"diagnostics","unitPaise":35000}]'::jsonb
  )
  ON CONFLICT (workspace_id, version) DO NOTHING;

  INSERT INTO public.billing_drafts (id, consultation_id, line_items, subtotal, tax, total, subtotal_paise, tax_paise, total_paise, discount, insurance_name, insurance_covered, patient_payable, payment_status, payment_method, receipt_no, status, revision)
  VALUES
    ('73000000-0000-4000-8000-000000000001', c_h3, '[{"description":"Outpatient Follow-up Consultation","category":"consultation","quantity":1,"unitPrice":500,"total":500},{"description":"HbA1c Assay","category":"laboratory","quantity":1,"unitPrice":450,"total":450}]'::jsonb, 950.00, 0.00, 950.00, 95000, 0, 95000, 0, 'Star Health Synthetic', 600.00, 350.00, 'paid', 'UPI', 'CLQ-2026-0003', 'finalized', 1),
    ('73000000-0000-4000-8000-000000000002', c_h4, '[{"description":"Outpatient Consultation & Lipid Review","category":"consultation","quantity":1,"unitPrice":700,"total":700},{"description":"12-Lead ECG","category":"diagnostics","quantity":1,"unitPrice":350,"total":350}]'::jsonb, 1050.00, 0.00, 1050.00, 105000, 0, 105000, 0, NULL, 0, 1050.00, 'pending', NULL, 'CLQ-2026-0004', 'draft', 1)
  ON CONFLICT (id) DO NOTHING;

  -- Consent & Data Consents
  INSERT INTO public.consent_records (id, consultation_id, patient_id, consent_type, otp_verified)
  VALUES ('74000000-0000-4000-8000-000000000001', c_h3, p1, 'written', true)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.data_consents (patient_id, purpose, description, enabled, managed_preference)
  VALUES
    (p1, 'clinical_care', 'Share approved summaries with treating workspace clinicians', true, true),
    (p1, 'deidentified_research', 'Allow rounded quarterly clinic activity counts', false, true)
  ON CONFLICT DO NOTHING;

  -- Chained Audit Log entries (insert-only, never updated)
  INSERT INTO public.audit_log (id, consultation_id, event_type, actor_id, actor_role, payload, hash, previous_hash, workspace_id, sequence_no, event_version)
  VALUES
    ('75000000-0000-4000-8000-000000000001', c_h3, 'encounter_created', u_doc1, 'doctor', '{"source":"synthetic_seed"}'::jsonb, encode(extensions.digest(convert_to('seed-1', 'UTF8'), 'sha256'), 'hex'), repeat('0', 64), ws_id, 1, 1),
    ('75000000-0000-4000-8000-000000000002', c_h3, 'encounter_finalized', u_doc1, 'doctor', jsonb_build_object('approvedVersionId', ev3), encode(extensions.digest(convert_to('seed-2', 'UTF8'), 'sha256'), 'hex'), encode(extensions.digest(convert_to('seed-1', 'UTF8'), 'sha256'), 'hex'), ws_id, 2, 1)
  ON CONFLICT (id) DO NOTHING;

END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
