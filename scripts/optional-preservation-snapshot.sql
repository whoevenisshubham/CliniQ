-- Bounded, read-only preservation digest snapshot across canonical domain tables.
-- Executes under REPEATABLE READ READ ONLY with explicit timeouts, zero DDL/DML, zero raw row leakage,
-- canonical additive-column exclusions, skipped-vs-empty distinction, and per-row hashing to bound memory.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '3s';

WITH canonical_tables(tablename, excluded_cols) AS (
  VALUES
    ('users', '{}'::text[]),
    ('workspaces', '{}'::text[]),
    ('workspace_memberships', '{}'::text[]),
    ('patients', '{}'::text[]),
    ('care_relationships', '{}'::text[]),
    ('consultations', '{}'::text[]),
    ('transcripts', '{}'::text[]),
    ('clinical_segments', '{reviewed_correction_of}'::text[]),
    ('clinical_drafts', '{clinical_context}'::text[]),
    ('clinical_proposals', '{clinical_context}'::text[]),
    ('emr_entries', '{}'::text[]),
    ('emr_versions', '{clinical_context}'::text[]),
    ('prescriptions', '{}'::text[]),
    ('medication_schedules', '{}'::text[]),
    ('adherence_events', '{}'::text[]),
    ('appointments', '{}'::text[]),
    ('availability_slots', '{}'::text[]),
    ('patient_queue', '{}'::text[]),
    ('queue_vital_events', '{}'::text[]),
    ('safety_alerts', '{}'::text[]),
    ('billing_drafts', '{}'::text[]),
    ('illustrative_tariffs', '{}'::text[]),
    ('family_members', '{}'::text[]),
    ('health_scores', '{}'::text[]),
    ('consent_records', '{}'::text[]),
    ('data_consents', '{}'::text[]),
    ('audit_log', '{}'::text[]),
    ('documents', '{}'::text[]),
    ('document_versions', '{reviewed_ocr}'::text[]),
    ('upload_operations', '{reviewed_ocr}'::text[]),
    ('document_grants', '{}'::text[]),
    ('document_chunks', '{}'::text[]),
    ('document_jobs', '{}'::text[]),
    ('ai_threads', '{}'::text[]),
    ('provider_allowances', '{ocr_max_input,ocr_max_output}'::text[]),
    ('provider_budgets', '{ocr_max_input,ocr_max_output}'::text[]),
    ('provider_attempts', '{raw_response}'::text[]),
    ('speech_operations', '{}'::text[]),
    ('speech_allowances', '{model,requested_language,min_interval_seconds,next_send_at}'::text[]),
    ('demo_sessions', '{}'::text[]),
    ('demo_storage_cleanup_queue', '{}'::text[]),
    ('demo_cleanup_operator_audit', '{}'::text[])
),
present_and_absent AS (
  SELECT ct.tablename,
         ct.excluded_cols,
         (pt.tablename IS NOT NULL) AS table_exists
    FROM canonical_tables ct
    LEFT JOIN pg_tables pt ON pt.schemaname = 'public' AND pt.tablename = ct.tablename
)
SELECT pa.tablename,
       pa.excluded_cols AS excluded_columns,
       CASE
         WHEN NOT pa.table_exists THEN NULL
         ELSE query_to_xml(
           format(
             'SELECT count(*)::bigint AS rows,
                     CASE WHEN count(*) = 0 THEN ''INCLUDED_EMPTY'' ELSE ''INCLUDED_NONEMPTY'' END AS table_status,
                     md5(coalesce(string_agg(row_digest, '''' ORDER BY row_digest), '''')) AS digest
                FROM (SELECT md5((to_jsonb(t) - %L::text[])::text) AS row_digest FROM public.%I t) s',
             pa.excluded_cols,
             pa.tablename
           ),
           false,
           true,
           ''
         )
       END AS snapshot_digest,
       CASE WHEN NOT pa.table_exists THEN 'SKIPPED_ABSENT_TABLE' ELSE 'INCLUDED' END AS table_inclusion_status
  FROM present_and_absent pa
 ORDER BY pa.tablename;

SELECT n.nspname || '.' || p.proname AS source_function_name,
       pg_get_function_identity_arguments(p.oid) AS identity_arguments,
       p.oid AS source_function_oid
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'private'
   AND p.proname = 'ai_sources_current';

ROLLBACK;
