# M8.3 — Realtime Acceptance Truth, Lifecycle Safety & Provider Gate Hardening

**Branch:** `codex/v2-containment`  
**Schema Migrations:** Unchanged at M8.2 (`22` forward migrations in `docs/rollout/generated-rollout-plan.json`; `remoteSchemaState: "NOT_VERIFIED"`).  
**Hosted Preview Scope (untouched during M8.3):** Vercel Preview `https://cliniqplus.vercel.app` (`cliniqplus-v2`) and Supabase `vjlbulywfkixfdsibqgc`.

---

## 1. Exact SQL RPC Contracts Enforced in Acceptance Tooling

`scripts/realtime-acceptance.mjs` aligns strictly with the M7.2 migration (`supabase/migrations/202612160003_m7_2_session_binding.sql`):

- **`provision_demo_session`:**
  - `p_owner_user_id`, `p_owner_auth_user_id`, `p_role`, `p_session_token_hash`, `p_ttl_minutes`, `p_idle_minutes`, `p_auth_session_id`
  - Validates `{ data, error }`, verifies `sessionId` and `workspaceId` are UUIDs, and discards ephemeral passwords/raw tokens immediately after provisioning.
- **`retire_demo_session`:**
  - `p_session_id`, `p_owner_user_id`, `p_token_hash`, `p_auth_session_id`
  - Validates `{ data, error }`, `data.retired === true`, and queries `demo_sessions` (`retired`), `workspace_memberships` (0 `active`), and `care_relationships` (0 unrevoked rows) **before** creating the retired-session channel subscription test.

Regression coverage exists in both unit mocks (`tests/unit/realtime-acceptance.test.ts`) and isolated PostgreSQL (`tests/integration/demo-isolation.test.ts`).

---

## 2. Strict Realtime Classification & Positive Delivery Proof

`subscribeWithResult()` and `classifyRealtimeSubscribeResult()` inspect `(status, err)` from `@supabase/realtime-js` and classify outcomes without secret/JWT leakage:

- `SUBSCRIBED`: explicit authorization & channel join success.
- `EXPLICIT_AUTH_DENIED`: `CHANNEL_ERROR` containing explicit authorization/RLS denial codes or messages (the **only** outcome accepted as proof of security denial).
- `TIMED_OUT`, `CLOSED`, `NETWORK_ERROR`, `INCONCLUSIVE`: transport or unknown failures — rejected as `INCONCLUSIVE` / `FAIL` in negative security checks and never treated as authorization denial.

Positive delivery registers the `clinic_event` listener (keyed to `runId` + `actorA.workspaceId`) **before** calling `httpSend()`, verifies bounded promise resolution for Actor A, verifies `0` deliveries to Actor B, and includes an optional public-channel check failing on anonymous `SUBSCRIBED` or `INCONCLUSIVE`. Remote `--live` Realtime execution remains **NOT RUN** in CI.

---

## 3. Verifiable Temporary-Actor Cleanup Semantics

`runLiveRealtimeAcceptance()` tracks every Auth user, application user, session, and Realtime channel from creation:

1. Removes every Realtime channel (`removeChannel()`), flagging any error, `"timed out"`, or `"error"`.
2. Retires sessions via `retire_demo_session(...)` and runs `cleanup_demo_session(p_session_id)` without bypassing active-work guards.
3. Unlinks synthetic `public.users` (`auth_user_id = NULL`, `is_active = false`, respecting `users_auth_identity_fk ON DELETE RESTRICT`) and deletes temporary Auth identities (`deleteUser`), verifying absence via `getUserById`.
4. Verifies 0 residual active sessions, 0 active memberships, 0 unrevoked care relationships, 0 pending/failed cleanup queue items, and reports intentionally retained `cleaned` session/workspace records under `expectedRetainedRecords`.
5. Preserves original assertion failures alongside `cleanup.errors`; any cleanup error fails the runner even if assertions passed.

---

## 4. Broadcast Refresh Auth Expiry & Hook Lifecycle (`useClinicRealtime`)

`src/hooks/useClinicRealtime.ts` centralizes outcome handling across **both** polling and Broadcast `triggerRefresh()`:

- HTTP `401` / `403` (status field or thrown error) from either path transitions immediately to `mode = "auth_required"`, cancels all timers, aborts in-flight `AbortController` requests, calls `removeChannel()`, and halts retries until reinitialized.
- Transient server/network failures during Broadcast preserve the healthy `broadcast` subscription while polling continues bounded exponential backoff (`6s`–`30s` with jitter).
- Setting `enabled = false` immediately resets `mode` to `"idle"` and tears down channels/timers.

Verified via fake-timer hook tests in `tests/unit/clinic-realtime.test.ts`.

---

## 5. Worker Timeout & Provider Gate Hardening

- **`drainDemoStorageCleanupQueue()` (`src/lib/server/demo/session.ts`):** Client-side `storageTimeoutMs` expiry does not cancel remote HTTP requests and cannot confirm deletion or failure. Timed-out rows return cleanly as `ambiguous` without calling `complete_demo_storage_cleanup(..., "failed")` (leaving the 2-minute SQL claim lease intact for safe post-lease idempotent reclaim), while HTTP 404/`NotFound` Storage responses resolve consistently with idempotent deletion.
- **`scripts/provider-acceptance.mjs`:** Separates connectivity/model-metadata probes (`deepgram_api_credentials`, `groq_text_completion`, `groq_ocr_model_discovery`) from unverified end-to-end capabilities (`deepgram_stt_e2e`, `groq_clinical_extraction_e2e`, `groq_ocr_inference_e2e`, `google_oauth_roundtrip` — always `NOT_RUN`), applies bounded `8_000ms` fetch timeouts, and restricts `--live` to `https://cliniqplus.vercel.app` + `vjlbulywfkixfdsibqgc` alongside explicit opt-in & spend confirmation flags.

---

## 6. Local vs Hosted Verification Status

- **Verified in Isolated Local + CI:** TypeScript, ESLint, offline unit suite (`tests/unit/**`), isolated Supabase SQL/RLS/outbox/RPC integration suite (`tests/integration/**`), webpack production build, worker/trace packaging, deterministic `generated-rollout-plan.json --verify`, and visible UI + API isolation Playwright suite (`tests/e2e/demo-isolation.spec.ts` observing polling fallback cleanly when local Realtime auth is absent).
- **NOT RUN (Owner Action Required):** Hosted migration rollout (`1..22`), hosted Realtime private-only toggle, remote `realtime:acceptance -- --live`, live Deepgram/Groq/OCR probes (`provider:acceptance -- --live`), interactive Google OAuth sign-in, external cron scheduling, and Vercel/Netlify deployment.
