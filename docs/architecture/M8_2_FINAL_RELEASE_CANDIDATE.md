# M8.2 — Final Release Candidate Integrity, Polling Resilience & Acceptance Engineering

**Migration:** `supabase/migrations/202612170003_m8_2_immutable_cleanup_audit.sql`  
**Branch:** `codex/v2-containment`  
**Hosted Preview Target (untouched during M8.2):** `vjlbulywfkixfdsibqgc`

---

## 1. Resilient Polling & Realtime Lifecycle (`useClinicRealtime`)

Previous versions allowed an unhandled rejection inside the `setTimeout` poll callback to skip `scheduleNextPoll()`, permanently terminating polling fallback after one transient network error. M8.2 hardens `src/hooks/useClinicRealtime.ts` and its three role callers (`DoctorDashboardClient`, `ReceptionistDashboardClient`, `PatientAppointmentsClient`):

1. **Rejected / Transient-Error Recovery:** `runRefresh()` catches rejections and non-ok responses, applying bounded exponential backoff (`6s` -> `30s` with jitter) and resetting back to `basePollMs` on recovery.
2. **Auth Expiry Stop (`auth_required`):** Any `401` or `403` outcome immediately sets `mode = "auth_required"`, cancels pending timers, removes the Broadcast channel, and stops polling so unauthenticated tabs do not spam retries.
3. **Overlap, Visibility & Broadcast Mutual Exclusion:** Only one poll refresh executes at a time (`pollInFlight`), hidden browser tabs pause timers and resume on `"visible"`, `SUBSCRIBED` Broadcast channels cancel pending fallback/poll timers immediately, and workspace changes/unmounts abort in-flight `AbortController` requests.
4. **Honest Status Badges:** Callers display `Live (Realtime)` strictly for `mode === "broadcast"`, `Synced (Polling)` / `Polling` for `mode === "polling"`, and `Sync paused` for `mode === "auth_required"`.

Verified via fake-timer unit tests in `tests/unit/clinic-realtime.test.ts`.

---

## 2. Genuinely Immutable Cleanup Operator Audit

`supabase/migrations/202612170003_m8_2_immutable_cleanup_audit.sql` hardens `public.demo_cleanup_operator_audit`:

- Replaces `ON DELETE CASCADE` on `item_id`, `session_id`, and `workspace_id` with `ON DELETE RESTRICT` so deleting a queue row, demo session, or workspace cannot cascade-delete operator audit history.
- Adds row-level `BEFORE UPDATE OR DELETE` trigger (`immutable_cleanup_audit`) and statement-level `BEFORE TRUNCATE` trigger (`immutable_cleanup_audit_truncate`) executing `private.prevent_demo_cleanup_operator_audit_mutation()`, raising `AUDIT_IMMUTABLE`.
- Revokes `UPDATE`, `DELETE`, and `TRUNCATE` from `PUBLIC`, `anon`, `authenticated`, and `service_role`, leaving `SELECT` and `INSERT` only for `service_role`.

---

## 3. Cleanup Worker Crash Consistency & Bounded Execution

`drainDemoStorageCleanupQueue()` in `src/lib/server/demo/session.ts`:

- Bounds default claims to `limit = 5` with concurrency `2` and a `4_000ms` timeout per `storage.remove()` call so hung Storage network requests cannot blow the 2-minute claim lease.
- Catches thrown network errors cleanly and acknowledges `"failed"` (preserving lease fencing via `claim_token`) without crashing remaining batch items. *(Note: M8.3 refines client-side Storage timeouts to remain `ambiguous` under the SQL lease without emitting a premature `"failed"` ack; see `docs/architecture/M8_3_ACCEPTANCE_HARDENING.md`.)*
- Counts `deleted`/`failed` strictly when `complete_demo_storage_cleanup()` returns `updated: true`, incrementing `ambiguous` on DB ack errors or stale claims (`updated: false`) so subsequent worker passes reclaim after lease expiry and delete idempotently.

---

## 4. Deterministic Rollout Manifest & Honest Acceptance Tooling

- `scripts/prepare-optional-rollout.mjs` generates `docs/rollout/generated-rollout-plan.json` (`22` forward migrations, `remoteSchemaState: "NOT_VERIFIED"`) with a deterministic `inputFingerprint` (omitting `sourceSha` and unverified fields) and supports `--verify` for CI reproducibility checks in `.github/workflows/ci.yml`.
- `scripts/realtime-acceptance.mjs` provides `--dry-run` and an opt-in `--live` runner gated on `ENABLE_REMOTE_REALTIME_ACCEPTANCE=true`, `CONFIRM_REMOTE_SYNTHETIC_MUTATION=true`, and project ref `vjlbulywfkixfdsibqgc` (checking remote schema readiness before provisioning temporary synthetic users and tearing them down in `finally`).
- `scripts/provider-acceptance.mjs` separates `--dry-run` configuration preflight, honest `--checklist` (`NOT_RUN`), and opt-in bounded `--live` checks (`ENABLE_LIVE_PROVIDER_ACCEPTANCE=true` + `CONFIRM_LIVE_PROVIDER_SPEND=true`).

All remote/live acceptance modes remain **NOT RUN** during M8.2 CI.
