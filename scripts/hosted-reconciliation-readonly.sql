-- Complete Read-Only Hosted Preview Reconciliation Export for Supabase Dashboard SQL Editor
-- Target project: cliniqplus-v2-preview (vjlbulywfkixfdsibqgc, ap-south-1)
-- Enforces REPEATABLE READ READ ONLY, bounded timeouts, zero temporary tables, zero DML/DDL,
-- zero patient clinical rows, zero credentials, and zero raw SECURITY DEFINER source bodies.

BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '3s';

-- [1] Project & database identity metadata
SELECT current_database() AS database_name,
       current_user AS inspection_role,
       current_setting('server_version') AS postgres_version,
       to_regclass('supabase_migrations.schema_migrations') IS NOT NULL AS has_migration_ledger,
       to_regclass('private.preview_provisioning') IS NOT NULL AS has_preview_provisioning;

-- [2] Migration ledger versions (non-crashing if supabase_migrations.schema_migrations is absent)
SELECT CASE
         WHEN to_regclass('supabase_migrations.schema_migrations') IS NOT NULL
         THEN query_to_xml('SELECT version FROM supabase_migrations.schema_migrations ORDER BY version', false, true, '')
         ELSE NULL
       END AS applied_migration_ledger;

-- [3] Per-migration expected relation existence + RLS metadata
WITH expected_relations(migration_file, schema_name, relation_name) AS (
  VALUES
    ('202610290001_workspace_administration.sql', 'private', 'admin_operations'),
    ('202610290002_authorized_research.sql', 'private', 'research_permissions'),
    ('202610290002_authorized_research.sql', 'private', 'research_authorizations'),
    ('202610290002_authorized_research.sql', 'private', 'research_operations'),
    ('202610290002_authorized_research.sql', 'private', 'research_releases'),
    ('202610290003_source_bound_safety.sql', 'private', 'safety_reviews'),
    ('202610290003_source_bound_safety.sql', 'private', 'safety_presentations'),
    ('202610290004_recovery_observations.sql', 'private', 'worker_observations'),
    ('202612160001_isolated_demo_sessions.sql', 'public', 'demo_sessions'),
    ('202612160002_m7_1_demo_isolation_hardening.sql', 'public', 'demo_storage_cleanup_queue'),
    ('202612170001_m8_realtime_auth_and_cleanup.sql', 'realtime', 'messages'),
    ('202612170002_m8_1_release_gate_hardening.sql', 'public', 'demo_cleanup_operator_audit')
)
SELECT er.migration_file,
       er.schema_name,
       er.relation_name,
       (c.oid IS NOT NULL) AS exists_in_catalog,
       coalesce(c.relrowsecurity, false) AS rls_enabled,
       coalesce(c.relforcerowsecurity, false) AS force_rls
  FROM expected_relations er
  LEFT JOIN pg_namespace n ON n.nspname = er.schema_name
  LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = er.relation_name AND c.relkind IN ('r', 'p')
 ORDER BY er.migration_file, er.schema_name, er.relation_name;

-- [4] Complete function & overload signatures + security attributes + semantic flags (NO prosrc bodies returned)
SELECT n.nspname AS schema_name,
       p.proname AS function_name,
       pg_get_function_identity_arguments(p.oid) AS identity_arguments,
       p.prosecdef AS security_definer,
       p.proconfig AS search_path_config,
       md5(coalesce(p.prosrc, '')) AS body_md5,
       (position('180000' in coalesce(p.prosrc, '')) > 0) AS semantic_180s_mark,
       (position('interval ''1 millisecond''' in coalesce(p.prosrc, '')) > 0) AS semantic_ms_lease,
       (position('5760000' in coalesce(p.prosrc, '')) > 0) AS semantic_5760k_receipt,
       (position('speech_model_binding' in coalesce(p.prosrc, '')) > 0) AS semantic_speech_model_binding,
       (position('ai_reserve_before_quota_window' in coalesce(p.prosrc, '')) > 0) AS semantic_ai_quota_wrapper,
       (coalesce(p.prosrc, '') ~* 'auth_session_id\s+IS\s+NULL') AS semantic_null_auth_wildcard,
       (position('[0-9a-f]{8}-' in coalesce(p.prosrc, '')) > 0) AS semantic_uuid_object_key_regex,
       (position('COALESCE(p_limit, 10), 25' in coalesce(p.prosrc, '')) > 0) AS semantic_claim_limit_25
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname IN ('public', 'private')
   AND p.prokind = 'f'
 ORDER BY n.nspname, p.proname, pg_get_function_identity_arguments(p.oid);

-- [5] Per-migration expected column signatures (type, nullability, default presence)
WITH expected_columns(migration_file, table_name, column_name) AS (
  VALUES
    ('202610250001_reviewable_ocr.sql', 'document_versions', 'reviewed_ocr'),
    ('202610250001_reviewable_ocr.sql', 'upload_operations', 'reviewed_ocr'),
    ('202610250001_reviewable_ocr.sql', 'provider_allowances', 'ocr_max_input'),
    ('202610250001_reviewable_ocr.sql', 'provider_allowances', 'ocr_max_output'),
    ('202610250001_reviewable_ocr.sql', 'provider_budgets', 'ocr_max_input'),
    ('202610250001_reviewable_ocr.sql', 'provider_budgets', 'ocr_max_output'),
    ('202610250002_disabled_live_speech.sql', 'speech_allowances', 'model'),
    ('202610250002_disabled_live_speech.sql', 'speech_allowances', 'requested_language'),
    ('202610250002_disabled_live_speech.sql', 'speech_allowances', 'min_interval_seconds'),
    ('202610250002_disabled_live_speech.sql', 'speech_allowances', 'next_send_at'),
    ('202610260001_bounded_speech_acceptance.sql', 'speech_operations', 'raw_provider_response'),
    ('202610260003_ai_raw_receipts.sql', 'provider_attempts', 'raw_response'),
    ('202610270002_clinical_meaning.sql', 'clinical_drafts', 'clinical_context'),
    ('202610270002_clinical_meaning.sql', 'clinical_proposals', 'clinical_context'),
    ('202610270002_clinical_meaning.sql', 'emr_versions', 'clinical_context'),
    ('202610270002_clinical_meaning.sql', 'clinical_segments', 'reviewed_correction_of'),
    ('202610290001_workspace_administration.sql', 'workspace_memberships', 'revision'),
    ('202612140001_unblock_and_upgrades.sql', 'document_chunks', 'embedding'),
    ('202612140001_unblock_and_upgrades.sql', 'document_chunks', 'search_tsv'),
    ('202612140001_unblock_and_upgrades.sql', 'clinical_drafts', 'icd_codes'),
    ('202612140001_unblock_and_upgrades.sql', 'clinical_drafts', 'field_provenance'),
    ('202612140001_unblock_and_upgrades.sql', 'clinical_drafts', 'gap_prompts'),
    ('202612140001_unblock_and_upgrades.sql', 'clinical_drafts', 'revision_diff_log'),
    ('202612140001_unblock_and_upgrades.sql', 'clinical_drafts', 'vernacular_summary'),
    ('202612140001_unblock_and_upgrades.sql', 'clinical_drafts', 'follow_up_due_at'),
    ('202612140001_unblock_and_upgrades.sql', 'emr_versions', 'icd_codes'),
    ('202612140001_unblock_and_upgrades.sql', 'emr_versions', 'verification_hash'),
    ('202612140001_unblock_and_upgrades.sql', 'emr_versions', 'audit_chain_prev'),
    ('202612140001_unblock_and_upgrades.sql', 'emr_versions', 'vernacular_summary'),
    ('202612140001_unblock_and_upgrades.sql', 'emr_versions', 'follow_up_due_at'),
    ('202612140001_unblock_and_upgrades.sql', 'users', 'is_demo'),
    ('202612140001_unblock_and_upgrades.sql', 'patients', 'is_demo'),
    ('202612140001_unblock_and_upgrades.sql', 'consultations', 'is_demo'),
    ('202612140001_unblock_and_upgrades.sql', 'billing_drafts', 'payment_status'),
    ('202612140001_unblock_and_upgrades.sql', 'billing_drafts', 'receipt_no'),
    ('202612150001_atomic_consultation_create.sql', 'consultations', 'idempotency_key'),
    ('202612160002_m7_1_demo_isolation_hardening.sql', 'demo_sessions', 'auth_session_id'),
    ('202612160002_m7_1_demo_isolation_hardening.sql', 'demo_sessions', 'retired_at'),
    ('202612160002_m7_1_demo_isolation_hardening.sql', 'demo_sessions', 'patient_id'),
    ('202612160002_m7_1_demo_isolation_hardening.sql', 'patients', 'demo_workspace_id'),
    ('202612160003_m7_2_session_binding.sql', 'demo_storage_cleanup_queue', 'claim_token'),
    ('202612160003_m7_2_session_binding.sql', 'demo_storage_cleanup_queue', 'claimed_by'),
    ('202612160003_m7_2_session_binding.sql', 'demo_storage_cleanup_queue', 'lease_until'),
    ('202612160003_m7_2_session_binding.sql', 'demo_storage_cleanup_queue', 'next_retry_at')
)
SELECT ec.migration_file,
       ec.table_name,
       ec.column_name,
       (c.column_name IS NOT NULL) AS column_exists,
       c.data_type,
       c.is_nullable,
       (c.column_default IS NOT NULL) AS has_default
  FROM expected_columns ec
  LEFT JOIN information_schema.columns c
    ON c.table_schema = 'public'
   AND c.table_name = ec.table_name
   AND c.column_name = ec.column_name
 ORDER BY ec.migration_file, ec.table_name, ec.column_name;

-- [6] Constraints and index definitions + validity state
SELECT n.nspname AS schema_name,
       c.relname AS table_name,
       k.conname AS constraint_name,
       k.contype AS constraint_type,
       k.confdeltype::text AS fk_on_delete_code,
       k.convalidated AS validated,
       pg_get_constraintdef(k.oid, true) AS definition
  FROM pg_constraint k
  JOIN pg_class c ON c.oid = k.conrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname IN ('public', 'private')
 ORDER BY n.nspname, c.relname, k.conname;

SELECT n.nspname AS schema_name,
       t.relname AS table_name,
       ic.relname AS index_name,
       ix.indisunique AS is_unique,
       ix.indisvalid AS is_valid,
       pg_get_indexdef(ix.indexrelid) AS index_definition
  FROM pg_index ix
  JOIN pg_class ic ON ic.oid = ix.indexrelid
  JOIN pg_class t ON t.oid = ix.indrelid
  JOIN pg_namespace n ON n.oid = ic.relnamespace
 WHERE n.nspname IN ('public', 'private')
 ORDER BY n.nspname, t.relname, ic.relname;

-- [7] Trigger definitions and exact target relation mapping
SELECT tn.nspname AS table_schema,
       c.relname AS table_name,
       tg.tgname AS trigger_name,
       fn.nspname AS function_schema,
       fp.proname AS function_name,
       pg_get_triggerdef(tg.oid, true) AS trigger_definition
  FROM pg_trigger tg
  JOIN pg_class c ON c.oid = tg.tgrelid
  JOIN pg_namespace tn ON tn.oid = c.relnamespace
  JOIN pg_proc fp ON fp.oid = tg.tgfoid
  JOIN pg_namespace fn ON fn.oid = fp.pronamespace
 WHERE tn.nspname IN ('public', 'private')
   AND NOT tg.tgisinternal
 ORDER BY tn.nspname, c.relname, tg.tgname;

-- [8] RLS & FORCE RLS state across public, private, storage, and realtime
SELECT n.nspname AS schema_name,
       c.relname AS table_name,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS force_rls
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname IN ('public', 'private', 'storage', 'realtime')
   AND c.relkind IN ('r', 'p')
 ORDER BY n.nspname, c.relname;

-- [9] Complete policy metadata across public, storage, and realtime
SELECT schemaname AS schema_name,
       tablename AS table_name,
       policyname AS policy_name,
       permissive,
       roles::text[] AS roles,
       cmd,
       qual,
       with_check
  FROM pg_policies
 WHERE schemaname IN ('public', 'storage', 'realtime')
 ORDER BY schemaname, tablename, policyname;

-- [10] Table and function execution grants for PUBLIC, anon, authenticated, and service_role
SELECT n.nspname AS schema_name,
       c.relname AS table_name,
       r.role_name,
       array_agg(p.priv ORDER BY p.priv) AS privileges
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  CROSS JOIN unnest(ARRAY['PUBLIC', 'anon', 'authenticated', 'service_role']) AS r(role_name)
  CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) AS p(priv)
 WHERE n.nspname IN ('public', 'private')
   AND c.relkind IN ('r', 'p')
   AND CASE
         WHEN r.role_name = 'PUBLIC' THEN EXISTS (
           SELECT 1 FROM aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
            WHERE a.grantee = 0 AND a.privilege_type = p.priv
         )
         ELSE has_table_privilege(r.role_name, c.oid, p.priv)
       END
 GROUP BY n.nspname, c.relname, r.role_name
 ORDER BY n.nspname, c.relname, r.role_name;

SELECT n.nspname AS schema_name,
       p.proname AS function_name,
       pg_get_function_identity_arguments(p.oid) AS identity_arguments,
       array_agg(r.role_name ORDER BY r.role_name) AS execute_roles
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  CROSS JOIN unnest(ARRAY['PUBLIC', 'anon', 'authenticated', 'service_role']) AS r(role_name)
 WHERE n.nspname IN ('public', 'private')
   AND p.prokind = 'f'
   AND CASE
         WHEN r.role_name = 'PUBLIC' THEN EXISTS (
           SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
            WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
         )
         ELSE has_function_privilege(r.role_name, p.oid, 'EXECUTE')
       END
 GROUP BY n.nspname, p.proname, p.oid
 ORDER BY n.nspname, p.proname;

-- [11] SECURITY DEFINER function security audit (metadata & definition hash only; no prosrc leaked)
SELECT n.nspname AS schema_name,
       p.proname AS function_name,
       pg_get_function_identity_arguments(p.oid) AS identity_arguments,
       p.proconfig AS search_path_config,
       EXISTS(SELECT 1 FROM unnest(coalesce(p.proconfig::text[], '{}')) c WHERE c ILIKE 'search_path=%') AS has_search_path,
       md5(coalesce(p.prosrc, '')) AS body_md5
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname IN ('public', 'private')
   AND p.prokind = 'f'
   AND p.prosecdef = true
 ORDER BY n.nspname, p.proname;

-- [12] Storage bucket configuration & storage.objects policies (never object paths or signed URLs)
SELECT id AS bucket_id,
       public AS is_public,
       file_size_limit,
       allowed_mime_types
  FROM storage.buckets
 ORDER BY id;

SELECT policyname, permissive, roles::text[] AS roles, cmd, qual, with_check
  FROM pg_policies
 WHERE schemaname = 'storage' AND tablename = 'objects'
 ORDER BY policyname;

-- [13] Extension versions (pgvector, pg_trgm, pgcrypto, etc.)
SELECT extname AS extension_name,
       extversion AS extension_version
  FROM pg_extension
 ORDER BY extname;

-- [14] Seed-specific aggregate evidence for 202612140002 (counts & immutable demo IDs only; zero PHI/names)
SELECT CASE
         WHEN to_regclass('public.workspaces') IS NOT NULL
          AND to_regclass('public.patients') IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'is_demo'
          )
         THEN query_to_xml(
           $seed_sql$
           SELECT
             EXISTS(SELECT 1 FROM public.workspaces WHERE id = '10000000-0000-4000-8000-000000000001') AS baseline_ws_exists,
             (SELECT is_demo FROM public.workspaces WHERE id = '10000000-0000-4000-8000-000000000001') AS baseline_ws_is_demo,
             (SELECT count(*)::int FROM public.users WHERE id IN (
               '10000000-0000-4000-8000-000000000101','10000000-0000-4000-8000-000000000102',
               '10000000-0000-4000-8000-000000000103','10000000-0000-4000-8000-000000000104',
               '10000000-0000-4000-8000-000000000105','10000000-0000-4000-8000-000000000201',
               '10000000-0000-4000-8000-000000000202','10000000-0000-4000-8000-000000000203',
               '10000000-0000-4000-8000-000000000204','10000000-0000-4000-8000-000000000205',
               '10000000-0000-4000-8000-000000000206'
             )) AS seed_users_matched,
             (SELECT count(*)::int FROM public.patients WHERE id BETWEEN '20000000-0000-4000-8000-000000000001' AND '20000000-0000-4000-8000-000000000006') AS seed_patients_matched,
             (SELECT count(*)::int FROM public.consultations WHERE id IN (
               '30000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000002',
               '30000000-0000-4000-8000-000000000003','30000000-0000-4000-8000-000000000004',
               '30000000-0000-4000-8000-000000000011','30000000-0000-4000-8000-000000000012'
             )) AS seed_consultations_matched,
             (SELECT count(*)::int FROM public.emr_versions WHERE id BETWEEN '40000000-0000-4000-8000-000000000001' AND '40000000-0000-4000-8000-000000000004') AS seed_emr_versions_matched
           $seed_sql$, false, true, ''
         )
         ELSE NULL
       END AS seed_aggregate_evidence;

-- [15] Realtime policy evidence
SELECT policyname,
       permissive,
       roles::text[] AS roles,
       cmd,
       qual,
       with_check
  FROM pg_policies
 WHERE schemaname = 'realtime'
   AND tablename = 'messages'
 ORDER BY policyname;

ROLLBACK;
