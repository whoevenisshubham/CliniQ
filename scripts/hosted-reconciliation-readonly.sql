-- Read-only hosted preview reconciliation script for Supabase Dashboard SQL Editor
-- Target project: cliniqplus-v2-preview (vjlbulywfkixfdsibqgc, ap-south-1)
-- Safe to run on production/preview DB: executes inside REPEATABLE READ READ ONLY and ends with ROLLBACK.
-- Outputs schema metadata, migration tracking, policy checks, and aggregate row presence ONLY (no patient rows or credentials).

BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '3s';

-- 1. Database & migration ledger check (non-crashing if supabase_migrations does not exist)
SELECT current_database() AS database_name,
       current_user AS inspection_role,
       current_setting('server_version') AS postgres_version,
       to_regclass('supabase_migrations.schema_migrations') IS NOT NULL AS has_migration_ledger,
       to_regclass('private.preview_provisioning') IS NOT NULL AS has_preview_provisioning;

SELECT CASE
         WHEN to_regclass('supabase_migrations.schema_migrations') IS NOT NULL
         THEN query_to_xml('SELECT version FROM supabase_migrations.schema_migrations ORDER BY version', false, true, '')
         ELSE NULL
       END AS applied_migration_ledger;

-- 2. Forward migration signature probe across M1..M8.3
SELECT
  to_regprocedure('public.optional_capabilities()') IS NOT NULL AS m_10250002_optional_capabilities,
  to_regprocedure('public.ai_admit(uuid,text,text,integer,integer,jsonb,integer)') IS NOT NULL AS m_10270002_ai_admit_v1,
  to_regclass('public.emr_versions') IS NOT NULL AS base_emr_versions,
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'emr_versions' AND column_name = 'verification_hash'
  ) AS m_12140001_verification_hash,
  to_regprocedure('public.match_patient_knowledge(uuid,text,vector,integer)') IS NOT NULL
    OR EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'match_patient_knowledge')
    AS m_12140001_match_patient_knowledge,
  EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'create_consultation_atomic'
  ) AS m_12150001_atomic_consultation,
  to_regclass('public.demo_sessions') IS NOT NULL AS m_12160001_demo_sessions,
  to_regclass('public.demo_storage_cleanup_queue') IS NOT NULL AS m_12160002_storage_cleanup_queue,
  EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'rotate_demo_session'
  ) AS m_12160003_rotate_demo_session,
  EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'private' AND p.proname = 'can_subscribe_clinic_queue'
  ) AS m_12170001_can_subscribe_clinic_queue,
  to_regclass('public.demo_cleanup_operator_audit') IS NOT NULL AS m_12170002_cleanup_operator_audit,
  EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'private' AND p.proname = 'prevent_demo_cleanup_operator_audit_mutation'
  ) AS m_12170003_immutable_cleanup_audit;

-- 3. Synthetic demo workspace seed presence (aggregate existence only)
SELECT CASE
         WHEN to_regclass('public.workspaces') IS NOT NULL
         THEN query_to_xml('SELECT count(*)::int AS demo_workspaces FROM public.workspaces WHERE is_demo = true', false, true, '')
         ELSE NULL
       END AS demo_workspace_count;

-- 4. RLS, Realtime, Storage & SECURITY DEFINER security audit
SELECT n.nspname AS schema_name, c.relname AS table_name,
       c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS force_rls
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE ((n.nspname = 'public' AND c.relkind IN ('r', 'p'))
   OR (n.nspname = 'realtime' AND c.relname = 'messages')
   OR (n.nspname = 'storage' AND c.relname = 'objects'))
ORDER BY 1, 2;

SELECT schemaname, tablename, policyname, cmd, roles, qual, with_check
FROM pg_policies
WHERE schemaname IN ('public', 'storage', 'realtime')
  AND (
    schemaname = 'realtime'
    OR trim(coalesce(qual, '')) = 'true'
    OR trim(coalesce(with_check, '')) = 'true'
  )
ORDER BY schemaname, tablename, policyname;

SELECT n.nspname AS schema_name, p.proname AS function_name,
       pg_get_function_identity_arguments(p.oid) AS arguments,
       p.proconfig AS search_path_config
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('public', 'private')
  AND p.prokind = 'f'
  AND p.prosecdef = true
ORDER BY 1, 2;

SELECT id, public, file_size_limit, allowed_mime_types
FROM storage.buckets
ORDER BY id;

-- 5. Conditional preservation digest (safe whether private.ai_sources_current exists or not)
SELECT to_regprocedure('private.ai_sources_current(public.document_jobs)') IS NOT NULL AS has_ai_sources_current;

ROLLBACK;
