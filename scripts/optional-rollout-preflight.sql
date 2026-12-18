-- Read-only preflight. Run privately only after target identity (vjlbulywfkixfdsibqgc) is independently verified.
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

SELECT CASE WHEN to_regclass('public.document_jobs') IS NOT NULL
         THEN (SELECT count(*) FROM public.document_jobs)
         ELSE NULL
       END AS document_jobs_count,
       CASE WHEN to_regclass('public.provider_budgets') IS NOT NULL
         THEN (SELECT count(*) FILTER (WHERE active > 0) FROM public.provider_budgets)
         ELSE NULL
       END AS active_provider_budgets,
       CASE WHEN to_regclass('public.speech_operations') IS NOT NULL
         THEN (SELECT count(*) FILTER (WHERE status = 'transmitting') FROM public.speech_operations)
         ELSE NULL
       END AS transmitting_speech;

SELECT id, public
  FROM storage.buckets
 WHERE id IN ('clinical-documents','clinical-audio-temp')
 ORDER BY id;

SELECT schemaname, tablename, policyname, roles, cmd, qual, with_check
  FROM pg_policies
 WHERE schemaname IN ('public','storage')
 ORDER BY schemaname, tablename, policyname;

-- Capture complete original-column row digests privately with scripts/optional-preservation-snapshot.sql
-- before and after any owner-authorized rollout. Confirm the 14-file accepted baseline in
-- docs/rollout/accepted-schema.json and the 23-migration plan in docs/rollout/generated-rollout-plan.json.
ROLLBACK;
