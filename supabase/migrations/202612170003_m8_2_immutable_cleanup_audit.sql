-- M8.2: Genuinely immutable operator cleanup audit trail (RESTRICT FKs, trigger guard, least-privilege grants)
BEGIN;

-- 1. Replace cascading FKs with ON DELETE RESTRICT so parent deletion cannot cascade-delete audit history
DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'public.demo_cleanup_operator_audit'::regclass
       AND contype = 'f'
  LOOP
    EXECUTE format('ALTER TABLE public.demo_cleanup_operator_audit DROP CONSTRAINT %I', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.demo_cleanup_operator_audit
  ADD CONSTRAINT demo_cleanup_operator_audit_item_id_fkey
    FOREIGN KEY (item_id) REFERENCES public.demo_storage_cleanup_queue(id) ON DELETE RESTRICT,
  ADD CONSTRAINT demo_cleanup_operator_audit_session_id_fkey
    FOREIGN KEY (session_id) REFERENCES public.demo_sessions(id) ON DELETE RESTRICT,
  ADD CONSTRAINT demo_cleanup_operator_audit_workspace_id_fkey
    FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE RESTRICT;

-- 2. Enforce append-only immutability on UPDATE, DELETE, and TRUNCATE
CREATE OR REPLACE FUNCTION private.prevent_demo_cleanup_operator_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'AUDIT_IMMUTABLE: public.demo_cleanup_operator_audit is append-only (operation=%)', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS immutable_cleanup_audit ON public.demo_cleanup_operator_audit;
CREATE TRIGGER immutable_cleanup_audit
  BEFORE UPDATE OR DELETE ON public.demo_cleanup_operator_audit
  FOR EACH ROW
  EXECUTE FUNCTION private.prevent_demo_cleanup_operator_audit_mutation();

DROP TRIGGER IF EXISTS immutable_cleanup_audit_truncate ON public.demo_cleanup_operator_audit;
CREATE TRIGGER immutable_cleanup_audit_truncate
  BEFORE TRUNCATE ON public.demo_cleanup_operator_audit
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.prevent_demo_cleanup_operator_audit_mutation();

-- 3. Narrow privileges: append-only (SELECT, INSERT) for service_role; zero access for anon/authenticated/PUBLIC
REVOKE ALL ON public.demo_cleanup_operator_audit FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.demo_cleanup_operator_audit TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
