# M7.1 — Demo Isolation Assurance, Fail-Closed Identity & Browser-Level Acceptance

**Migration:** `supabase/migrations/202612160002_m7_1_demo_isolation_hardening.sql`
**Scope:** Eliminates same-account concurrent demo leakage, fail-open cookie fallbacks, baseline patient mutation, and unsafe reset (`p_force: true`).

---

## 1. Threat Model & Trust Boundaries

1. **Same-Account Concurrent Visitors (`@cliniq.demo`):**
   - Two independent browser visitors signing into `dr.arjun@cliniq.demo` (or `priya.sharma@cliniq.demo`) share `auth.uid()` and `public.users.id`, but receive **distinct `auth.sessions` rows** and distinct `auth.jwt()->>'session_id'` JWT claims.
   - `demo_sessions.auth_session_id` binds each provisioned sandbox (`workspace_id`) to the exact Supabase Auth `session_id` claim.
   - `private.current_app_user_id()`, `private.current_demo_session_workspace()`, `private.has_workspace_role()`, `private.owns_patient()`, and `workspace_memberships` RLS (`memberships_self`) enforce this boundary inside PostgreSQL—not only in Next.js server code.

2. **Fail-Closed Identity & Provisioning:**
   - Missing, tampered, expired, or retired `cliniq_demo_sid` cookies for any `@cliniq.demo` account throw `401 DEMO_SESSION_EXPIRED` in `resolvePrincipal()` and never fall back to baseline `workspace_memberships`.
   - `POST /api/auth/login` uses a narrow `bootstrapDemoLogin` lookup strictly during password sign-in; if `provisionIsolatedDemoSession()` fails, login signs out locally, deletes `cliniq_demo_sid`, and returns `503 DEMO_PROVISION_UNAVAILABLE`.
   - `POST /api/auth/logout` retires the active `demo_sessions` row (`retire_demo_session`) before clearing cookies.

3. **Baseline Immutability & Patient Cloning:**
   - `provision_demo_session` validates `p_role = v_user.role`, denies clinical `care_relationships` to `admin`, enforces `intake`-only scope for `receptionist`, and clones up to 6 deterministic baseline patients (`ORDER BY created_at ASC, id ASC`) with `demo_workspace_id = v_ws_id`.
   - `private.protect_baseline_demo_records()` (`BEFORE UPDATE OR DELETE` on `public.patients` and `public.workspaces`) blocks any mutation to shared baseline synthetic rows (`is_demo = true AND demo_workspace_id IS NULL` or baseline workspace `10000000-0000-4000-8000-000000000001`).

4. **Safe Reset & Storage Cleanup Outbox:**
   - `POST /api/demo/session` never passes `p_force: true`. It checks for active consultations (5-minute grace), `transmitting` speech operations, and `queued`/`running` document jobs, returning `409 DEMO_RESET_BLOCKED` if active work exists.
   - `cleanup_demo_session` enqueues Storage keys owned by sandbox-cloned patients into `public.demo_storage_cleanup_queue`, drained asynchronously via `drainDemoStorageCleanupQueue()`.

5. **Cryptographic & Cookie Hardening:**
   - `DEMO_SESSION_SECRET` is documented in `.env.example` and required in production (with SHA-256 domain-separated fallback only if `SUPABASE_SERVICE_ROLE_KEY` is configured; hardcoded fallback is strictly disallowed in `NODE_ENV === "production"`).
   - `demoCookieOptions()` sets `httpOnly: true`, `sameSite: "lax"`, `secure: true` in production or HTTPS origins, and `maxAge` bound to DB `expires_at`.

---

## 2. Verification Matrix

- **Unit Tests:** `npm run test:unit` (cookie HMAC signing, `extractAuthSessionId`, `demoCookieOptions`, fail-closed login, `resolvePrincipal`).
- **Isolated Postgres + Auth + Storage Integration:** `tests/integration/demo-isolation.test.ts` (same-account concurrent sessions, PostgREST RLS, baseline immutability, role mismatch, `retire_demo_session`, Storage isolation & cleanup queue).
- **Playwright Browser E2E:** `tests/e2e/demo-isolation.spec.ts` (`playwright-e2e` CI job against `next build` + `next start` + isolated local Supabase).
