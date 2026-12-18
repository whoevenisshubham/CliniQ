-- M8.4.2: Explicitly revoke EXECUTE from PUBLIC, anon, and authenticated on
-- public.create_consultation_atomic (migration 16 only revoked FROM PUBLIC,
-- leaving Supabase default schema EXECUTE grants for anon & authenticated).
BEGIN;

REVOKE ALL ON FUNCTION public.create_consultation_atomic(
  uuid, uuid, uuid, text, text, text, uuid, text, jsonb, uuid, text, text, timestamptz, text
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_consultation_atomic(
  uuid, uuid, uuid, text, text, text, uuid, text, jsonb, uuid, text, text, timestamptz, text
) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
