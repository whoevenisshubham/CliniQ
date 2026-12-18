# M8.1 — Release Gate Corrections, Realtime Transport & Complete Retention Inventory

**Migration:** `supabase/migrations/202612170002_m8_1_release_gate_hardening.sql`

---

## 1. Summary of Release-Gate Corrections

1. **Stateless Server Broadcast (`httpSend`):** `broadcastQueueChange()` uses `channel.httpSend("clinic_event", payload, { timeout: 3000 })` on `{ config: { private: true } }` and returns `{ status: "accepted" | "rejected" | "timeout" | "unconfigured" | "network_error" }`.
2. **Least-Privilege Realtime Policy:** `clinic_queue_private_read` on `realtime.messages` is restricted to `extension = 'broadcast'` only (Presence removed).
3. **Bounded Polling Fallback (Replaces Process-Local SSE):** `useClinicRealtime()` uses private Realtime Broadcast first and falls back to bounded, visibility-aware authenticated polling (`6s`–`30s` with jitter). `/api/queue/stream` returns `410 SSE_REPLACED_BY_POLLING` so no cross-instance `EventEmitter` illusion remains.
4. **Cron HTTP Compatibility:** `/api/internal/demo-cleanup` exports both `GET` (Vercel Cron) and `POST` (external schedulers) sharing one `CRON_SECRET` (`timingSafeEqual`) + bounded (`25` sessions / `10` Storage objects) handler. Remote cron remains disabled in `vercel.json`.
5. **Cleanup Acknowledgment & Operator Audit:** `drainDemoStorageCleanupQueue()` counts `deleted`/`failed` only when `complete_demo_storage_cleanup()` returns `updated: true`, reporting `ambiguous` otherwise. `requeue_failed_demo_storage_cleanup()` preserves original `error_code`, enforces allowlisted `recovery_reason`, and writes to `public.demo_cleanup_operator_audit`. `scripts/demo-cleanup.mjs` enforces allowlisted `--project-ref=vjlbulywfkixfdsibqgc` and `--confirm-ref`.
6. **Authoritative Rollout Manifest:** `scripts/prepare-optional-rollout.mjs` generates `docs/rollout/generated-rollout-plan.json` (`remoteSchemaState: "NOT_VERIFIED"`).

---

## 2. Complete Relational Retention & Cleanup Inventory

**Operational meaning of `cleaned`:** All interactive access is revoked (`workspace_memberships.status = 'inactive'`, `care_relationships.revoked_at`, `demo_sessions.status = 'cleaned'`), mutable scratch workflow rows are deleted, and queued `clinical-documents` Storage objects are deleted (`pending = 0 AND failed = 0`), while immutable approved clinical/audit provenance and shared synthetic baseline fixtures are preserved by design.

| Table | Ownership Path | Mutable / Immutable | Cleanup Behavior | Retained Rationale | FK Dependencies |
|---|---|---|---|---|---|
| `users` | `id` (`is_demo`) | Mutable | Retained | Auth identity link & audit FK | `auth.users` |
| `workspaces` | `id` (`is_demo`) | Mutable | Retained (access revoked) | `consultations`/`audit_log` FK integrity | — |
| `workspace_memberships` | `workspace_id`, `user_id` | Mutable | Set `status = 'inactive'` | Preserves membership history while revoking access | `workspaces`, `users` |
| `demo_sessions` | `id`, `workspace_id`, `auth_session_id` | Lifecycle | `active`→`retired`/`expired`→`cleanup_pending`→`cleaned`/`cleanup_failed` | Auditability & idempotency tombstone | `workspaces`, `users`, `patients` |
| `demo_storage_cleanup_queue` | `session_id`, `workspace_id` | Outbox | `pending`→`deleted`/`failed` | Tracks Storage deletion completion | `demo_sessions`, `workspaces` |
| `demo_cleanup_operator_audit` | `item_id`, `session_id` | Append-only (`ON DELETE RESTRICT`, M8.2 immutable trigger) | Retained | Operator requeue provenance | `demo_storage_cleanup_queue`, `demo_sessions`, `workspaces` |
| `patients` (baseline) | `demo_workspace_id IS NULL` | Trigger-protected | Never deleted (`BASELINE_DEMO_IMMUTABLE`) | Shared synthetic portfolio baseline | `users` |
| `patients` (cloned) | `demo_workspace_id` | Mutable | Retained if `consultations`/`documents` exist | FK target for preserved encounters/docs | `workspaces` |
| `care_relationships` | `workspace_id`, `patient_id` | Mutable | Set `revoked_at = now()` | Revokes clinical/intake access immediately | `patients`, `workspaces`, `users` |
| `patient_queue` | `workspace_id` | Mutable | **Deleted** | Scratch intake queue state | `patients`, `workspaces`, `consultations` |
| `queue_vital_events` | `queue_id` | Mutable | **Deleted** | Scratch triage vitals | `patient_queue` |
| `consultations` | `workspace_id` | Mixed | Retained | `emr_versions`/`audit_log` FK target | `patients`, `users`, `workspaces` |
| `clinical_drafts` | `consultation_id` | Mutable | **Deleted** if no `emr_versions` | Unapproved scratch draft removed; approved snapshot provenance preserved | `consultations` |
| `clinical_segments` | `consultation_id` | Mutable | **Deleted** | Scratch transcript utterances | `consultations` |
| `clinical_proposals` | `consultation_id` | Mutable | **Deleted** | Scratch AI proposals | `consultations` |
| `emr_versions` | `consultation_id` | **Immutable** (`approved_immutable` trigger) | **Preserved** | Legal/clinical approval provenance & SHA-256 seal | `consultations` |
| `audit_log` | `consultation_id`, `workspace_id` | **Immutable** (append-only chain) | **Preserved** | SHA-256 hash chain integrity | `consultations`, `users` |
| `documents` | `patient_id` | Mutable | Retained (inaccessible after session retirement) | Provenance for `document_versions` | `patients`, `users` |
| `document_versions` | `document_id` | Immutable bytes | Storage object **deleted via outbox**; metadata retained | Object deletion provenance | `documents` |
| `document_jobs` | `document_id` | Operational | Protected while `queued`/`running` | Prevents mid-flight worker corruption | `documents`, `document_versions` |
| `upload_operations` | `patient_id` | Operational | Protected while `reserved`/`stored`/`cleaning` | Prevents mid-flight upload corruption | `patients`, `documents` |
| `speech_operations` | `consultation_id` | Operational | Protected while `admitted`/`transmitting`/`responded`/`outcome_unknown` | Preserves uncertain/in-flight provider state | `consultations` |
| `speech_allowances` | `consultation_id` | Operational | Retained | Quota/allowance audit | `consultations` |
| `safety_alerts` | `consultation_id` | Mutable | **Deleted** | Scratch encounter alerts | `consultations` |
| `billing_drafts` | `consultation_id` | Mutable | **Deleted** | Scratch billing lines | `consultations` |
| `appointments` | `patient_id` | Mutable | **Deleted** | Scratch sandbox bookings | `patients`, `users` |
| `family_members` | `patient_id` | Mutable | **Deleted** | Scratch sandbox family tree | `patients` |
| `health_scores` | `patient_id` | Mutable | **Deleted** | Scratch sandbox score | `patients` |
