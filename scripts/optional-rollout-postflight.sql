-- Read-only postflight; do not confuse schema readiness with enabled provider capability.
-- Verifies critical security invariants including order-23 create_consultation_atomic privileges.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '3s';

SELECT CASE WHEN to_regprocedure('public.optional_capabilities()') IS NOT NULL
         THEN public.optional_capabilities()
         ELSE NULL
       END AS optional_capabilities;

SELECT p.oid::regprocedure AS function,
       p.prosecdef AS security_definer,
       p.proconfig AS search_path_config,
       EXISTS (
         SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
          WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
       ) AS public_execute,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_execute
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.proname IN (
     'ocr_admit','ocr_review_admit','ocr_cancel','ocr_claim','ocr_reserve',
     'ocr_before_send_fail','optional_capabilities','speech_reserve','create_consultation_atomic'
   )
 ORDER BY p.proname, p.oid;

SELECT id, public
  FROM storage.buckets
 WHERE id IN ('clinical-documents','clinical-audio-temp')
 ORDER BY id;

SELECT conrelid::regclass AS relation, conname, convalidated, pg_get_constraintdef(oid) AS definition
  FROM pg_constraint
 WHERE conrelid = ANY (ARRAY[
         to_regclass('public.document_jobs'),
         to_regclass('public.provider_budgets'),
         to_regclass('public.speech_operations'),
         to_regclass('public.speech_allowances'),
         to_regclass('public.demo_cleanup_operator_audit')
       ])
   AND conrelid IS NOT NULL
 ORDER BY conrelid, conname;

SELECT schemaname, tablename, policyname, roles, cmd, qual, with_check
  FROM pg_policies
 WHERE schemaname IN ('public','storage','realtime')
 ORDER BY schemaname, tablename, policyname;

SELECT c.relname AS realtime_table,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS force_rls_enabled
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'realtime'
   AND c.relname = 'messages';

ROLLBACK;
