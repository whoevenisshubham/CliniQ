# M8.4 / M8.4.1 — Hosted Preview Read-Only Reconciliation & Release Go/No-Go

**Target Repository:** `whoevenisshubham/CliniQ` (`codex/v2-containment`)  
**Untouched Production Branch:** `main` (`d2fadb62a87137ff0f7920803cc06563dcce282a`)  
**Documented Supabase Preview Target:** `vjlbulywfkixfdsibqgc` (`cliniqplus-v2-preview`, region `ap-south-1` per owner dashboard)  
**Documented Vercel Preview Origin:** `https://cliniqplus.vercel.app`  
**Generated Rollout Plan Baseline:** `docs/rollout/accepted-schema.json` (14 baseline/accepted files) + `docs/rollout/generated-rollout-plan.json` (23 forward migrations, `remoteSchemaState: "NOT_VERIFIED"`).

---

## 1. Release Verdict: `NO-GO (BLOCKED_CREDENTIALS + BLOCKED_VERCEL_SSO)`

**Code & Reconciliation Mechanism Status:** M8.4.1/M8.4.2 complete on `codex/v2-containment` (typed 23-migration manifest in [`scripts/migration-probes-manifest.mjs`](../../scripts/migration-probes-manifest.mjs), PostgreSQL catalog inspector in [`scripts/reconcile-hosted-preview.mjs`](../../scripts/reconcile-hosted-preview.mjs), and 15-section read-only SQL Editor export in [`scripts/hosted-reconciliation-readonly.sql`](../../scripts/hosted-reconciliation-readonly.sql)).  
**Hosted Rollout Readiness:** **BLOCKED** — M8.4.1 hardens the **inspection mechanism only**; no hosted SQL was run, no migrations/seeds/crons were executed, and the hosted database state remains **`UNKNOWN` / `NOT_VERIFIED`**. Both read-only CLI and SQL Editor outputs are **read-only inspection evidence, never deployment authorization**.

---

## 2. Six Orthogonal Verification Layers (Do Not Conflate)

Reconciliation separates six distinct verification layers because a green ledger row or object name alone never proves correctness:

1. **Ledger Evidence:** Whether `supabase_migrations.schema_migrations` exists and records a migration version (`PRESENT` / `ABSENT` / `UNREADABLE`). Dashboard SQL Editor applies do not write this ledger.
2. **Object Existence:** Whether expected tables, columns, indexes, constraints, triggers, functions, or policies exist in PostgreSQL catalogs (`pg_class`, `information_schema.columns`, `pg_proc`, `pg_policies`, etc.).
3. **Exact Definition Match:** Whether existing objects match intended overload argument type tuples (`speech_reserve` 5-arg vs dropped 4-arg, `touch_demo_session` 4-arg, `cleanup_demo_session` 1-arg, `requeue_failed_demo_storage_cleanup` 3-arg), constraint validation (`convalidated`), FK delete behavior (`ON DELETE RESTRICT` vs `CASCADE`), index validity/uniqueness (`indisvalid`, `indisunique`), trigger-to-table/event binding, and semantic invariants on overlapping signatures (`202610290005` 180s / 5.76MB limits on `speech_stream_mark` / `speech_stream_receipt`).
4. **Data Seed Evidence:** Deterministic 5-state aggregate verification (`SEED_ABSENT`, `SEED_PARTIAL`, `SEED_COMPLETE`, `SEED_UNEXPECTED`, `INSUFFICIENT_EVIDENCE`) on `202612140002_rich_portfolio_seed.sql` using fixed synthetic UUID counts and `is_demo` checks—completely independent of `schema_migrations` and returning zero PHI/names.
5. **Security Invariant Verification:** `relrowsecurity` / `relforcerowsecurity`, broadcast-only `realtime.messages` policy (`extension = 'broadcast'`, excluding `'presence'`), `SECURITY DEFINER` `search_path` (`proconfig`), absence of wildcard `auth_session_id IS NULL` inside RLS helpers, and exact privilege checks (`service_role` execute restrictions, `INSERT, SELECT`-only grants on `demo_cleanup_operator_audit`).
6. **Hosted Dashboard Setting Verification:** Settings external to PostgreSQL schemas—Supabase Dashboard Realtime *Allow public access* toggle (must be OFF), Google OAuth client/redirect URI, Vercel Deployment Protection / SSO, and Vercel Preview environment variables (`DEMO_SESSION_SECRET >= 32`, `CRON_SECRET >= 16`)—remain manual owner dashboard checks.

---

## 3. Seven-State Migration Classification Model

Every migration (`1..23`) in [`scripts/reconcile-hosted-preview.mjs`](../../scripts/reconcile-hosted-preview.mjs) classifies strictly as:

- `APPLIED_MATCH`: Ledger version exists AND every required material signature, security invariant, and (where applicable) semantic/seed check passed.
- `NOT_APPLIED`: Ledger version absent AND all expected material objects/seed rows absent.
- `APPLIED_DRIFT`: Ledger version exists, but at least one definition, grant, constraint, index, trigger, policy, semantic flag, or seed invariant fails.
- `APPLIED_UNTRACKED`: All required material objects/invariants (or `SEED_COMPLETE`) match, but migration is absent from `schema_migrations`.
- `PARTIAL_UNTRACKED`: Some expected objects/seed rows exist, absent from `schema_migrations`, with missing or drifted definitions/grants.
- `LEDGER_ONLY`: Recorded in `schema_migrations`, yet zero expected schema objects (or `SEED_ABSENT`) exist in the database.
- `UNKNOWN`: Insufficient catalog permissions (`42501`), unsupported signature, unexecuted check, or unavailable metadata (`remoteSchemaState` remains `"NOT_VERIFIED"`).

Never promote `UNKNOWN`, `LEDGER_ONLY`, `PARTIAL_UNTRACKED`, or `APPLIED_UNTRACKED` to `APPLIED_MATCH` automatically.

---

## 4. Safe Connection, Snapshot & Report Output Rules

- **Session-Mode TLS Enforced:** `CLINIQ_PREVIEW_DATABASE_URL` must target `db.vjlbulywfkixfdsibqgc.supabase.co` (`postgres`) or an explicitly copied session-pooler host (`aws-*.pooler.supabase.com` with `postgres.vjlbulywfkixfdsibqgc`) strictly on port **`5432`** with verified TLS (`ssl: { rejectUnauthorized: true }`). Transaction-pooler port **`6543`**, weak `sslmode` (`disable|allow|prefer|no-verify`), derived hostnames, and foreign refs are refused.
- **Read-Only Transaction Boundary:** Both CLI queries and SQL Editor scripts wrap execution in `BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY; ... ROLLBACK;` with bounded timeouts (`statement_timeout = 15s`, `lock_timeout = 3s`) and `finally { ROLLBACK; end(); }`.
- **Two Output Tiers:**
  - Private detailed evidence report (never committed): `tests/infra/.runtime/hosted-reconciliation-report.json` + sanitized companion `tests/infra/.runtime/hosted-reconciliation-summary.json`.
  - Sanitized summary exposes only `sourceSha`, `targetProjectRef`, `connectionMode` (never full URL/hostname/credentials), `inspectedAt`, per-migration pass/fail/unknown counts, `securitySummary`, `storageMetadata` (bucket id/public/limit only), `seedStatus`, `httpBuildCheck`, `unresolvedChecks`, and `goNoGoStatus`—never raw `prosrc` SQL bodies or patient rows.
- **Preservation Snapshot Safety ([`scripts/optional-preservation-snapshot.sql`](../../scripts/optional-preservation-snapshot.sql)):** Read-only `REPEATABLE READ` per-row MD5 aggregation (avoids loading unbounded concatenated JSON text into memory), explicit canonical column exclusions, `INCLUDED` vs `SKIPPED_ABSENT_TABLE` vs `INCLUDED_EMPTY` reporting, and safe `pg_proc` check for `private.ai_sources_current`.

---

## 5. Exact Owner Read-Only Inspection Instructions

To obtain actual hosted preview evidence before authorizing any rollout:

### Option A — Automated Local Read-Only CLI (Owner Shell Only)
1. In a private local shell (never commit or paste into chat), export your copied Supabase **Session pooler** (port `5432`) or direct **Session** URI for `vjlbulywfkixfdsibqgc` (`sslmode=require`) to `CLINIQ_PREVIEW_DATABASE_URL`.
2. Run:
   ```powershell
   npm run reconcile:preview -- --write-report
   ```
3. Inspect `tests/infra/.runtime/hosted-reconciliation-summary.json` (and detailed `hosted-reconciliation-report.json`).

### Option B — Supabase Dashboard SQL Editor (15 Read-Only Result Sets)
1. Open **Supabase Dashboard -> `cliniqplus-v2-preview` (`vjlbulywfkixfdsibqgc`, `ap-south-1`) -> SQL Editor**.
2. Execute [`scripts/hosted-reconciliation-readonly.sql`](../../scripts/hosted-reconciliation-readonly.sql) (produces 15 structured metadata/grant/policy/seed result sets inside `REPEATABLE READ READ ONLY; ... ROLLBACK;`).
3. If `has_migration_ledger`, `pg_class`/`pg_proc` definitions, and `public.workspaces` checks match a pre-rollout baseline, run [`scripts/optional-preservation-snapshot.sql`](../../scripts/optional-preservation-snapshot.sql) privately before/after any future owner-authorized migration.
4. Check `https://cliniqplus.vercel.app/api/build` in an authenticated browser session (behind Vercel SSO) plus Supabase Realtime Settings (*Allow public access* OFF) and Vercel Preview env vars (`DEMO_SESSION_SECRET`, `CRON_SECRET`).
5. **M8.4.2 / M8.6 Order-16 & Order-23 Privilege Protection:** Both order 16 (`202612150001_atomic_consultation_create.sql`, updated before hosted application while still `NOT_APPLIED`) and forward-only defense-in-depth order 23 ([`202612180001_revoke_public_consultation_rpc_execute.sql`](../../supabase/migrations/202612180001_revoke_public_consultation_rpc_execute.sql)) explicitly revoke `PUBLIC`, `anon`, and `authenticated` `EXECUTE` on `public.create_consultation_atomic` and grant `EXECUTE` to `service_role` only.

---

## 6. M8.5A Deterministic Rollout Planner & Nine-Stage Gate

Run `npm run plan:rollout -- --write-report --summary` (using [`scripts/plan-preview-rollout.mjs`](../../scripts/plan-preview-rollout.mjs) and [`scripts/rollout-disposition.mjs`](../../scripts/rollout-disposition.mjs)) to convert `tests/infra/.runtime/hosted-reconciliation-summary.json` (`schemaVersion: "2"`) and manual dashboard evidence (`manualEvidenceSchemaVersion: "1"`) into `hosted-rollout-disposition.json` + `hosted-rollout-disposition-summary.json` (`hostedExecutionAuthorized: false`).

1. **Nine Distinct Release Stages (Never Conflate):** (1) Read-only reconciliation -> (2) Evidence validation (target ref, exact SHA, <= 24h age, session-mode TLS, build SHA, zero secrets/PHI) -> (3) Migration disposition -> (4) Owner review -> (5) Backup and preservation snapshot -> (6) Explicit migration authorization -> (7) Hosted application -> (8) Postflight verification -> (9) Release acceptance.
2. **Classification-to-Disposition Rules:**
   - `APPLIED_MATCH` -> `SKIP_VERIFIED`.
   - `NOT_APPLIED` -> `APPLY_CANDIDATE`.
   - `APPLIED_UNTRACKED` -> `HOLD_MANUAL_REVIEW` (never safe to rerun automatically; never auto-insert ledger).
   - `PARTIAL_UNTRACKED`, `LEDGER_ONLY`, `UNKNOWN` -> blocker (`HOLD_MANUAL_REVIEW` / `BLOCKED`).
   - `APPLIED_DRIFT` -> blocker (`HOLD_MANUAL_REVIEW`), **except** the narrowly proven order-16 (`APPLIED_DRIFT` with exact `anon`/`authenticated` `EXECUTE` drift only) -> order-23 (`REMEDIATION_CANDIDATE`) pair when no unrelated migration has drift or partial/untracked state.
   - Order 15 (`202612140002_rich_portfolio_seed.sql`) -> separate seed disposition (`SEED_CANDIDATE`, `SEED_VERIFIED`, `HOLD_MANUAL_REVIEW`, or `BLOCKED`), never merged into schema candidates.
3. **Non-Authorization Guarantee:** Neither local CI rehearsal nor a `PLAN_READY_FOR_OWNER_REVIEW` output authorizes hosted execution (`hostedExecutionAuthorized: false`). `remoteSchemaState` remains `"NOT_VERIFIED"` until the owner runs real read-only inspection; no hosted migration has been applied by M8.5A or M8.5A.1.
4. **M8.5A.1 Evidence Integrity & Provenance:** Every migration entry is cross-checked for unique check arrays, exact numeric count equality, ledger consistency (`APPLIED_MATCH` requires `inLedger: true` and `0` failures; `NOT_APPLIED` requires `inLedger: false` and absence-only checks), exact `classificationTotals`, non-empty `securitySummary`, `deployedPreviewCommitIdentityVerified.observedSha === expectedSourceSha`, OAuth `NOT_APPLICABLE_DISABLED` reason + timestamp, and clean-tree scoped provenance (`verifyRolloutProvenance`). Manual evidence is owner-supplied data, not cryptographic proof—the owner must independently verify each dashboard setting.
5. **Release Progression Stages:** (1) Source implementation complete -> (2) Local isolated verification complete -> (3) Hosted evidence inspected (M8.5B confirmed `ledgerStatus: "ABSENT"`, `1..12` & `14` `APPLIED_UNTRACKED`, `15` `SEED_COMPLETE`, `13` & `16..23` pending; Vercel `/api/build` verified via authenticated browser) -> (4) Owner-approved Group A history adoption (`supabase migration repair --status applied`) & Group B ordered schema rollout -> (5) Postflight accepted (`APPLIED_MATCH`) -> (6) Production promotion.
6. **M8.6 Explicit `ABSENT`-Ledger & Predecessor-Aware Semantics:** When `supabase_migrations.schema_migrations` does not exist remotely (`ledgerStatus: "ABSENT"`), `inLedger` is `null` (never coerced to `false`) and `APPLIED_MATCH`/`APPLIED_DRIFT`/`LEDGER_ONLY` remain invalid. Orders `13` (`202610290005`), `18` (`202612160002`), and `19` (`202612160003`) classify as `NOT_APPLIED` only when their exact predecessor state (including target/predecessor indexes) is positively verified and zero target-specific effects exist.
