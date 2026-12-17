# M8.4 — Hosted Preview Read-Only Reconciliation & Release Go/No-Go

**Target Repository:** `whoevenisshubham/CliniQ` (`codex/v2-containment`)  
**Untouched Production Branch:** `main` (`d2fadb62a87137ff0f7920803cc06563dcce282a`)  
**Documented Supabase Preview Target:** `vjlbulywfkixfdsibqgc` (`cliniqplus-v2-preview`, region `ap-south-1` per owner dashboard)  
**Documented Vercel Preview Origin:** `https://cliniqplus.vercel.app`  
**Generated Rollout Plan Baseline:** `docs/rollout/accepted-schema.json` (14 baseline/accepted files) + `docs/rollout/generated-rollout-plan.json` (22 forward migrations, `remoteSchemaState: "NOT_VERIFIED"`).

---

## 1. Release Verdict: `NO-GO (BLOCKED_CREDENTIALS + BLOCKED_VERCEL_SSO)`

**Code & CI Readiness:** Ready for owner inspection (`codex/v2-containment` Phase A hardening complete, local typecheck/lint/unit/build and rollout verification executed cleanly, pending final GitHub Actions run check).  
**Hosted Rollout Readiness:** **BLOCKED** — No migrations, seeds, cron activation, or deployments may execute on `vjlbulywfkixfdsibqgc` or `https://cliniqplus.vercel.app` until the owner completes the two read-only reconciliation checks below:

1. **Hosted PostgreSQL Reconciliation (`BLOCKED_CREDENTIALS`):** `CLINIQ_PREVIEW_DATABASE_URL` is not present locally (`HAS_PREVIEW_DB_ENV=False`), and no read-only database password/connection string exists in this environment. Remote table, trigger, RLS policy, `schema_migrations` ledger, and seed state are therefore **`UNKNOWN`** (unverified against live PostgreSQL).
2. **Hosted Vercel Build Identity Check (`BLOCKED_VERCEL_SSO`):** Read-only `GET https://cliniqplus.vercel.app/api/build` and `GET https://cliniqplus.vercel.app/` both returned **`HTTP 302`** redirecting to `https://vercel.com/sso-api?...` (Vercel Deployment Protection / SSO). The currently deployed commit SHA on `cliniqplus.vercel.app` is therefore **`UNVERIFIED`**.

> **Important integrity rule:** `docs/rollout/generated-rollout-plan.json` intentionally retains `"remoteSchemaState": "NOT_VERIFIED"`, and `docs/rollout/accepted-schema.json` remains untouched. Neither manifest may be marked verified without an actual completed read-only PostgreSQL inspection.

---

## 2. Phase A (M8.3.1) Engineering Hardening Summary

Before attempting any remote reconciliation, the remaining M8.3 acceptance-tooling and E2E gaps were fixed and unit-tested:

| Item | File(s) Updated | Engineering Fix |
|---|---|---|
| **Resilient Cleanup Finalizer** | [`scripts/realtime-acceptance.mjs`](../../scripts/realtime-acceptance.mjs) | Added `runCleanupStep(label, op)` so every channel removal, session retire/cleanup, user unlink, Auth user deletion, and post-cleanup invariant query executes even if an earlier cleanup step throws, preserving `assertions.error` cleanly. |
| **Strict User Unlink Read-Back** | [`scripts/realtime-acceptance.mjs`](../../scripts/realtime-acceptance.mjs) | After `.update({ auth_user_id: null, is_active: false })`, performs `.select("id,auth_user_id,is_active").single()` read-back verification and fails cleanup on unlink mismatch/error. |
| **Strict Auth Absence Check** | [`scripts/realtime-acceptance.mjs`](../../scripts/realtime-acceptance.mjs) | Audited `@supabase/auth-js@2.97.0` `GoTrueAdminApi.getUserById`: accepts `guErr.status === 404` / `user_not_found` (or empty null-error response), while HTTP `429`, `5xx`, or unknown errors mark cleanup verification failed (`VERIFY_AUTH_USER_INCONCLUSIVE`). |
| **Strict `removeChannel` Contract** | [`scripts/realtime-acceptance.mjs`](../../scripts/realtime-acceptance.mjs) | Audited `@supabase/supabase-js@2.97.0` (`Promise<'ok' \| 'timed out' \| 'error'>`); only exact `"ok"` marks `entry.removed = true`. |
| **Tightened Auth-Denial Classifier** | [`scripts/realtime-acceptance.mjs`](../../scripts/realtime-acceptance.mjs) | Removed overly broad bare tokens (`policy`, `permission`, `unauthorized`) and checked transport/socket and internal/5xx/policy-timeout errors (`"Policy evaluation timed out"`, `"Internal server error during policy check"`, `"Unexpected server error"`) BEFORE explicit authorization codes/phrases so server/network faults always classify as `NETWORK_ERROR` or `INCONCLUSIVE`. |
| **Decoupled Provider vs Scheduling Preflight** | [`scripts/provider-acceptance.mjs`](../../scripts/provider-acceptance.mjs) | Separated readiness categories (`providerConnectivity`, `targetAndOrigin`, `demoSession`, `scheduledCleanup`, `googleOAuth`, `syntheticFixtures`) so missing `CRON_SECRET` surfaces as `hasSchedulingBlocker: true` without marking `--dry-run` provider connectivity failed; all `--live` safety gates remain unchanged. |
| **Browser E2E & Audit Wording** | [`src/components/admin/AdminAuditClient.tsx`](../../src/components/admin/AdminAuditClient.tsx), [`tests/e2e/demo-isolation.spec.ts`](../../tests/e2e/demo-isolation.spec.ts) | Changed `"tamper-proof"` -> `"tamper-evident"`; strengthened Doctor (`/doctor/patients` pre/post-reset DOM checks + `/consultations` `Live Encounter` & `Diffs (` verification) and Patient Appointments (`Upcoming Appointments` & `Book Appointment`) assertions. |
| **Read-Only Hosted Reconciliation Tool** | [`scripts/reconcile-hosted-preview.mjs`](../../scripts/reconcile-hosted-preview.mjs), [`scripts/hosted-reconciliation-readonly.sql`](../../scripts/hosted-reconciliation-readonly.sql), [`tests/unit/reconcile-hosted-preview.test.ts`](../../tests/unit/reconcile-hosted-preview.test.ts) | Added strict target-ref (`vjlbulywfkixfdsibqgc`) + verified-TLS PostgreSQL validator, `REPEATABLE READ READ ONLY; ... ROLLBACK;` object/ledger inspector, non-crashing SQL Editor script, and `/api/build` SSO probe. |

---

## 3. Observed Current Environment & Read-Only Checks

Executed with **0 remote writes, 0 migrations applied, 0 seed operations, and 0 external paid API calls**:

- **`node scripts/reconcile-hosted-preview.mjs --dry-run --write-report` (exit `0`):**
  - `status`: `"BLOCKED_CREDENTIALS"` (`hasPreviewDatabaseUrl: false`)
  - `httpBuildCheck`: `{ status: "BLOCKED_VERCEL_SSO", httpStatus: 302, redirectedToSso: true }`
  - Sanitized JSON report written to gitignored `tests/infra/.runtime/hosted-reconciliation-report.json`.
- **`node scripts/provider-acceptance.mjs --checklist` (exit `0`):**
  - `targetPreviewRef`: `"vjlbulywfkixfdsibqgc"`
  - `categories.providerConnectivity.ready`: `true` (`deepgram`, `groqText`, `groqOcr` configured locally)
  - `categories.scheduledCleanup.ready`: `false` (`blocker: "CRON_SECRET_MISSING"`)
  - `categories.googleOAuth.ready`: `true` (`CONFIGURED`)
  - All external/E2E capabilities remain `"NOT_RUN"`.
- **`node scripts/prepare-optional-rollout.mjs --verify` (exit `0`):**
  - Confirmed deterministic 22-migration forward plan (`inputFingerprint: "bae5eaf7d8dc04d13c38f701f639052b9e542580e92b41df7fa2f7d3c14451eb"`, `remoteSchemaState: "NOT_VERIFIED"`).

---

## 4. Migration Inventory & Current Hosted Classification (`1..22`)

Because no read-only hosted PostgreSQL connection was available locally, all 22 forward migrations remain **`UNKNOWN`** on `vjlbulywfkixfdsibqgc` until the owner runs Section 5 below.

| Order | Migration File | Key Target Objects Probed | Live Hosted Status |
|---:|---|---|---|
| 1–13 | `202610250001_reviewable_ocr.sql` .. `202610290005_extended_streaming.sql` | `ai_claim`, `ai_admit`, `optional_capabilities`, `speech_reserve`, `private.admin_operations`, `private.research_*`, `private.safety_*`, `private.worker_observations` | `UNKNOWN` *(Blocked: no preview DB credentials)* |
| 14 | `202612140001_unblock_and_upgrades.sql` | `emr_versions.verification_hash`, `trg_emr_version_prepare_seal`, `match_patient_knowledge`, `clinical_drafts.field_provenance` | `UNKNOWN` |
| 15 | `202612140002_rich_portfolio_seed.sql` | Synthetic demo baseline workspace (`10000000-0000-4000-8000-000000000001`) | `UNKNOWN` |
| 16 | `202612150001_atomic_consultation_create.sql` | `create_consultation_atomic`, `consultations_workspace_idempotency_uq` | `UNKNOWN` |
| 17 | `202612160001_isolated_demo_sessions.sql` | `demo_sessions`, `provision_demo_session`, `touch_demo_session`, `cleanup_demo_session` | `UNKNOWN` |
| 18 | `202612160002_m7_1_demo_isolation_hardening.sql` | `demo_storage_cleanup_queue`, `demo_sessions.auth_session_id`, `trg_protect_baseline_patients` | `UNKNOWN` |
| 19 | `202612160003_m7_2_session_binding.sql` | `rotate_demo_session`, `idx_demo_sessions_active_owner_auth_uniq`, `private._create_demo_sandbox` | `UNKNOWN` |
| 20 | `202612170001_m8_realtime_auth_and_cleanup.sql` | `private.can_subscribe_clinic_queue`, `claim_demo_storage_cleanup`, `requeue_failed_demo_storage_cleanup` | `UNKNOWN` |
| 21 | `202612170002_m8_1_release_gate_hardening.sql` | `demo_cleanup_operator_audit`, `clinic_queue_private_read` (`extension = 'broadcast'`) | `UNKNOWN` |
| 22 | `202612170003_m8_2_immutable_cleanup_audit.sql` | `prevent_demo_cleanup_operator_audit_mutation`, `immutable_cleanup_audit` | `UNKNOWN` |

**Classification Rules Once Inspected:**
- `APPLIED_MATCH`: Signature objects exist AND version exists in `supabase_migrations.schema_migrations` -> safe to skip if verified clean.
- `APPLIED_UNTRACKED` / `PARTIAL_UNTRACKED`: Objects exist (e.g., via SQL Editor) without ledger tracking or partially applied -> **inspect drift manually before running subsequent migrations**.
- `APPLIED_DRIFT`: Ledger entry exists but required objects/columns/policies differ -> **STOP and reconcile manually**.
- `NOT_APPLIED`: 0 objects and 0 ledger rows -> **queue in exact `order` after owner authorization**.

---

## 5. Exact Owner Read-Only Inspection Instructions

Before authorizing any migration rollout, complete **one** of these read-only database inspections plus the Vercel build check:

### Option A — Automated Local Read-Only CLI (Requires Owner Read-Only Postgres URI)
1. In a private local shell (never commit or paste into chat), export a verified `vjlbulywfkixfdsibqgc` Postgres connection string (`sslmode=require`) to `CLINIQ_PREVIEW_DATABASE_URL`.
2. Run:
   ```powershell
   npm run reconcile:preview -- --write-report
   ```
3. Review the private report at `tests/infra/.runtime/hosted-reconciliation-report.json` (verifies all 22 migrations, RLS flags, permissive policies, `SECURITY DEFINER` `search_path` hygiene, and buckets).

### Option B — Supabase Dashboard SQL Editor (No Local DB URI Needed)
1. Open **Supabase Dashboard -> `cliniqplus-v2-preview` (`vjlbulywfkixfdsibqgc`, `ap-south-1`) -> SQL Editor**.
2. Copy and run [`scripts/hosted-reconciliation-readonly.sql`](../../scripts/hosted-reconciliation-readonly.sql) (runs inside `REPEATABLE READ READ ONLY; ... ROLLBACK;` with non-crashing existence checks).
3. Inspect the returned metadata tables:
   - Migration ledger presence (`has_migration_ledger`, `applied_migration_ledger`).
   - Presence booleans for `m_10250002` through `m_12170003`.
   - Security audit tables (`tablesMissingRls`, `realtime.messages` policies, `prosecdef` `search_path`, `storage.buckets`).
4. **Conditional preservation check:** Only if `has_ai_sources_current = true` in step 3, also run [`scripts/optional-preservation-snapshot.sql`](../../scripts/optional-preservation-snapshot.sql) before any rollout and retain digests privately for post-rollout comparison.
5. **Vercel Deployment Check:** Sign in via browser to `https://cliniqplus.vercel.app/api/build` (behind Vercel SSO) and verify whether the deployed commit matches `codex/v2-containment` before authorizing deployment/migrations.
6. **Vercel Environment Variable Check:** Confirm `DEMO_SESSION_SECRET` (`>= 32` chars) and `CRON_SECRET` (`>= 16` chars) are configured for Preview in Vercel Project Settings before enabling scheduled cleanup.
