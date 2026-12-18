-- Read-only preflight. Run privately only after target identity (vjlbulywfkixfdsibqgc) is independently verified.
-- Uses to_regclass/to_regprocedure + query_to_xml so absent optional tables/functions never cause parse-time errors.
-- No secret, actor text, password, key, PHI, or function source is returned.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '3s';

SELECT current_database() AS database_name, current_setting('server_version') AS database_version;

SELECT to_regclass('supabase_migrations.schema_migrations') IS NOT NULL AS has_migration_ledger,
       to_regprocedure('public.optional_capabilities()') IS NULL AS optional_schema_absent,
       to_regprocedure('public.document_claim(uuid)') IS NOT NULL AS established_document_worker,
       to_regprocedure('public.ai_reconcile()') IS NOT NULL AS established_recovery,
       to_regprocedure('public.create_consultation_atomic(uuid,uuid,uuid,text,text,text,uuid,text,jsonb,uuid,text,text,timestamptz,text)') IS NOT NULL AS has_atomic_consultation_rpc;

SELECT table_name, column_name, data_type
  FROM information_schema.columns
 WHERE table_schema = 'public'
   AND table_name IN ('document_jobs','document_versions','provider_allowances','provider_budgets','speech_operations','speech_allowances')
 ORDER BY table_name, ordinal_position;

SELECT to_regclass('public.document_jobs') IS NOT NULL AS has_document_jobs,
       CASE WHEN to_regclass('public.document_jobs') IS NOT NULL
         THEN (xpath('/table/row/cnt/text()', query_to_xml('SELECT count(*) AS cnt FROM public.document_jobs', false, true, '')))[1]::text::bigint
         ELSE NULL
       END AS document_jobs_count,
       to_regclass('public.provider_budgets') IS NOT NULL AS has_provider_budgets,
       CASE WHEN to_regclass('public.provider_budgets') IS NOT NULL
         THEN (xpath('/table/row/cnt/text()', query_to_xml('SELECT count(*) FILTER (WHERE active > 0) AS cnt FROM public.provider_budgets', false, true, '')))[1]::text::bigint
         ELSE NULL
       END AS active_provider_budgets,
       to_regclass('public.speech_operations') IS NOT NULL AS has_speech_operations,
       CASE WHEN to_regclass('public.speech_operations') IS NOT NULL
         THEN (xpath('/table/row/cnt/text()', query_to_xml('SELECT count(*) FILTER (WHERE status = ''transmitting'') AS cnt FROM public.speech_operations', false, true, '')))[1]::text::bigint
         ELSE NULL
       END AS transmitting_speech;

SELECT CASE WHEN to_regclass('storage.buckets') IS NOT NULL
         THEN query_to_xml('SELECT id, public FROM storage.buckets WHERE id IN (''clinical-documents'',''clinical-audio-temp'') ORDER BY id', false, true, '')::text
         ELSE 'STORAGE_BUCKETS_ABSENT'
       END AS storage_buckets_xml;

SELECT schemaname, tablename, policyname, roles, cmd, qual, with_check
  FROM pg_policies
 WHERE schemaname IN ('public','storage')
 ORDER BY schemaname, tablename, policyname;

-- Capture complete original-column row digests privately with scripts/optional-preservation-snapshot.sql
-- before and after any owner-authorized rollout. Confirm the 14-file accepted baseline in
-- docs/rollout/accepted-schema.json and the 23-migration plan in docs/rollout/generated-rollout-plan.json.
ROLLBACK;
