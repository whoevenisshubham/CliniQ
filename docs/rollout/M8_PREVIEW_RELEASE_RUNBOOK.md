# M8 — Hosted Preview Release Runbook (`vjlbulywfkixfdsibqgc`)

**Status:** Rehearsed & verified in isolated CI (`codex/v2-containment`). **No migrations or settings have been applied to hosted preview `vjlbulywfkixfdsibqgc`.**

---

## 1. Pending Migrations (Apply in Exact Order)

1. `supabase/migrations/202612150001_atomic_consultation_create.sql`
2. `supabase/migrations/202612160001_isolated_demo_sessions.sql`
3. `supabase/migrations/202612160002_m7_1_demo_isolation_hardening.sql`
4. `supabase/migrations/202612160003_m7_2_session_binding.sql`
5. `supabase/migrations/202612170001_m8_realtime_auth_and_cleanup.sql`

---

## 2. Preconditions & Operator Actions

1. **Backup:** Capture a Supabase dashboard backup / `pg_dump --schema-only` of `vjlbulywfkixfdsibqgc` before applying migrations.
2. **Environment Variables (Names Only):**
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
   - `APP_ORIGIN`, `NEXT_PUBLIC_APP_URL`, `DEMO_SESSION_SECRET` (`>= 32` chars), `CRON_SECRET` (`>= 16` chars)
   - `DEEPGRAM_API_KEY`, `GROQ_API_KEY`, `AI_SPEECH_MODEL`, `AI_TEXT_MODEL`, `OCR_VISION_MODEL`
3. **Manual Supabase Dashboard Settings (Outside SQL):**
   - **Realtime:** Disable *Allow public access* in Realtime Settings so only private channels (`clinic_queue_private_read`) are permitted.
   - **Auth:** Verify Google OAuth redirect URI (`https://<preview-domain>/auth/callback`) if `GOOGLE_AUTH_ENABLED=true`.
4. **Apply Migrations & Seed Link:**
   - Apply the 5 migrations in order via Supabase SQL Editor or `npx supabase db push` (only with owner authorization).
   - Run `npm run seed:demo` to ensure synthetic `@cliniq.demo` accounts are linked.
5. **Post-Migration Validation Queries:**
   - Verify `SELECT count(*) FROM pg_policies WHERE schemaname='realtime' AND tablename='messages' AND policyname='clinic_queue_private_read';` returns `1`.
   - Verify `SELECT count(*) FROM public.demo_sessions WHERE status='active' AND (auth_session_id IS NULL OR length(trim(auth_session_id))=0);` returns `0`.
   - Run `npm run provider:acceptance -- --dry-run`.
6. **Scheduled Cleanup & Failed Outbox Recovery:**
   - Configure an external scheduler (e.g., Vercel Cron) to `POST /api/internal/demo-cleanup` with `Authorization: Bearer $CRON_SECRET`.
   - Inspect/recover failed Storage items via `npm run demo:cleanup -- --dry-run` followed by `npm run demo:cleanup -- --apply --ids=<uuid1>,<uuid2>`.
7. **Rollback / Forward Recovery:**
   - Never run destructive down-migrations. Disable optional flags (`SPEECH_ENABLED=false`, `OCR_ENABLED=false`, `AI_ENABLED=false`) or pause cron if an issue arises.
