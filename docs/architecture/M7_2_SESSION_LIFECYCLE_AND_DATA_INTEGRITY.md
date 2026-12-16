# M7.2 — Authentication Binding, Atomic Session Lifecycle & Demo Data Integrity

**Migration:** `supabase/migrations/202612160003_m7_2_session_binding.sql`
**Preceded By:** [M7_1_DEMO_SESSION_SECURITY.md](M7_1_DEMO_SESSION_SECURITY.md)

---

## 1. Mandatory Auth-Session Identity Binding

1. **Identity Source (`getVerifiedAuthSessionId`):**
   - Server-side `src/lib/server/demo/session.ts` obtains `session_id` exclusively from Supabase Auth (`client.auth.getClaims()` verifying `claims.sub === expectedAuthUserId` and `UUID_RE.test(claims.session_id)`), never from request headers or bodies.
2. **Database Binding & Uniqueness:**
   - Legacy active `demo_sessions` rows lacking `auth_session_id` are retired during migration.
   - `demo_sessions_active_auth_session_chk` guarantees `status <> 'active' OR (auth_session_id IS NOT NULL AND length(trim(auth_session_id)) > 0)`.
   - `idx_demo_sessions_active_owner_auth_uniq` enforces uniqueness on `(owner_user_id, auth_session_id) WHERE status = 'active'`.
   - PostgreSQL RLS helpers (`private.current_demo_session_workspace()`, `private.current_app_user_id()`, `private.owns_patient()`) require exact equality `ds.auth_session_id = auth.jwt()->>'session_id'` with **zero** `IS NULL` fallback.
3. **Application-Layer Verification:**
   - `validateAndTouchDemoSession()` passes `p_auth_session_id` into `touch_demo_session()`, which verifies `owner_user_id`, `session_token_hash`, `auth_session_id`, and active `auth.sessions` membership.
   - `resolvePrincipal()` attaches `Principal.demoSession` (`sessionId`, `workspaceId`, `authSessionId`, `demoPatientId`), and `resolveAuthorizedPatient()` scopes demo patients strictly to `demoPatientId` + `demo_workspace_id`.

---

## 2. Concurrency-Safe Provisioning & Atomic Reset (`rotate_demo_session`)

- `provision_demo_session()` acquires `pg_advisory_xact_lock(hashtextextended('demo-prov:' || user_id || ':' || auth_session_id, 0))`, verifies `auth.sessions`, retires any prior active session for that `(owner_user_id, auth_session_id)`, and calls `private._create_demo_sandbox()`.
- `rotate_demo_session()` executes reset in a single ACID transaction:
  1. Advisory lock + `SELECT ... FOR UPDATE` on the current `demo_sessions` row.
  2. Verifies `owner_user_id`, `session_token_hash`, `auth_session_id`, and `auth.sessions`.
  3. Blocks (`409 DEMO_RESET_BLOCKED`) if ANY consultation is `status = 'active'` (regardless of age), any `speech_operations` row is in `('reserved', 'transmitting', 'outcome_unknown')`, any `document_jobs` row is in `('queued', 'running')`, or any `upload_operations` row is in `('reserved', 'stored', 'cleaning')`.
  4. Atomically retires the old session, deactivates memberships/care relationships, and provisions the replacement sandbox. Any error rolls back the entire transaction.

---

## 3. Logout, Truthful Cleanup Lifecycle & Retention Policy

- **Logout (`POST /api/auth/logout`):** Calls `retire_demo_session(p_session_id, p_owner_user_id, p_token_hash, p_auth_session_id)` before `signOut({ scope: "local" })`, preventing cross-browser cookie retirement and failing closed (`503`) if DB retirement fails unexpectedly.
- **Cleanup States:** `active` → `expired` / `retired` → `cleanup_pending` (while Storage objects remain in `demo_storage_cleanup_queue`) → `cleaned` (only when `pending = 0 AND failed = 0`) or `cleanup_failed` (after 3 failed attempts).
- **Concurrency-Safe Storage Outbox:** `claim_demo_storage_cleanup()` uses `FOR UPDATE SKIP LOCKED` with a 2-minute lease (`claim_token`, `lease_until`) restricted to `bucket_id = 'clinical-documents'` and UUID object keys. `complete_demo_storage_cleanup()` transitions parent `demo_sessions` truthfully.
- **Retention & Immutable History:** `emr_versions` and `audit_log` are preserved as immutable provenance; mutable sandbox records (`patient_queue`, `clinical_drafts` without `emr_versions`, `billing_drafts`, `safety_alerts`, `appointments`, `family_members`, `health_scores`) are deleted on cleanup.
- **Scheduling Status:** `cleanup_expired_demo_sessions()` and `drainDemoStorageCleanupQueue()` are callable internally; hosted remote cron scheduling is **NOT CONFIGURED**.

---

## 4. Workspace Relationship & Role Integrity

| Role | `workspace_memberships` | `care_relationships` | Starter `patient_queue.doctor_id` |
|---|---|---|---|
| `doctor` | `doctor` (`active`) | `clinical` on up to 6 cloned patients | `v_user.id` (valid workspace doctor) |
| `receptionist` | `receptionist` (`active`) | `intake` on up to 6 cloned patients | `NULL` (unassigned; never unrelated global doctor) |
| `nurse` | `nurse` (`active`) | `intake` on up to 6 cloned patients | `NULL` (unassigned) |
| `patient` | None (`patients` unique constraint respected via `demo_sessions.patient_id`) | None (`owns_patient` via `demo_sessions.patient_id`) | `NULL` |
| `admin` | `admin` (`active`) | None | None |
| `research` | `research` (`active`) | None | None |
