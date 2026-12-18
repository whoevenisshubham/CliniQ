# M8 — Realtime Authorization, Operational Cleanup & Auth Matrix

**Migration:** `supabase/migrations/202612170001_m8_realtime_auth_and_cleanup.sql`

---

## 1. Realtime Private-Channel Authorization

- **Client & Server Parity:** Both `useClinicRealtime()` (`src/hooks/useClinicRealtime.ts`) and `broadcastQueueChange()` (`src/lib/server/realtime/queue-broadcast.ts`) use `{ config: { private: true } }` on `clinic-queue:{workspaceId}`.
- **PostgreSQL RLS (`realtime.messages`):**
  - `private.can_subscribe_clinic_queue(p_topic text)` rejects malformed topics (`!~ '^clinic-queue:[0-9a-f-]{36}$'`) and authorizes:
    - Staff (`doctor`, `receptionist`, `nurse`, `admin`) via `private.has_workspace_role(ws_id, ...)` (which enforces `demo_sessions.auth_session_id = auth.jwt()->>'session_id'` for demo accounts).
    - Patients only for their active `demo_sessions.workspace_id` (matching `auth_session_id`) or active `care_relationships` for non-demo patients.
  - `clinic_queue_private_read` (`FOR SELECT TO authenticated`) is the only policy on `realtime.messages`; clients cannot `INSERT` broadcast messages.
  - **Known Supabase Limitation:** Established Realtime WebSocket connections cache authorization until JWT expiry/refresh; retiring a session immediately blocks *new* channel joins and REST/RPC calls.
- **SSE Fallback (`GET /api/queue/stream`):** Derives `workspaceIds` strictly from `principal.memberships` or `principal.demoSession.workspaceId` (for demo patients), never from query strings, and emits strictly non-PHI payloads.
- **Hosted Setting Required:** Disable **Allow public access** in Supabase Dashboard → Realtime Settings on `vjlbulywfkixfdsibqgc` to enforce private-only channels globally.

---

## 2. Route Authorization Matrix (Service-Role Routes)

| Route Group | Auth Helper | Scope Enforcement |
|---|---|---|
| `/api/auth/login` | `resolvePrincipal(client, { bootstrapDemoLogin })` + `getVerifiedAuthSessionId()` | Compensates (`retireIsolatedDemoSession`) if post-provision cookie write fails |
| `/api/auth/logout` | `resolvePrincipal` + `getVerifiedAuthSessionId()` | Retires only the matching `(session_id, token_hash, auth_session_id)` |
| `/api/demo/session` | `requireAuthContext()` + `getVerifiedAuthSessionId()` | Single-tx `rotate_demo_session` (`409` on active clinical/speech/doc/upload work) |
| `/api/patients`, `/api/patients/[id]/*` | `requireAuthContext()` + `resolveAuthorizedPatient()` | Pins demo patients to `demoSession.demoPatientId` + `demo_workspace_id` |
| `/api/queue`, `/api/queue/stream` | `requireAuthContext()` + `resolveActiveWorkspaceId()` | Scoped to `principal.memberships` / `demoSession.workspaceId` |
| `/api/consultations`, `/api/clinical/*` | `requireAuthContext()` + `resolveAuthorizedConsultation()` | Enforces `doctor` role, `care_relationships`, and `workspace_id` |
| `/api/documents/*` | `requireAuthContext()` + `private.can_read_document` | Private Storage proxy; no signed URLs |
| `/api/admin/*` | `requireAuthContext()` + `requireRole(['admin'])` | Scoped to active workspace membership |
| `/api/internal/demo-cleanup` | `CRON_SECRET` (`timingSafeEqual`) | Fails closed (`503` if unset, `401` if invalid); bounded `25` items |

---

## 3. Complete Data Retention & Deletion Inventory

| Table / Store | Classification | Cleanup Action |
|---|---|---|
| `patient_queue`, `queue_vital_events` | Mutable demo workflow | Deleted by `cleanup_demo_session` |
| `clinical_drafts` (without `emr_versions`), `clinical_proposals`, `clinical_segments` | Mutable unapproved draft | Deleted by `cleanup_demo_session` |
| `billing_drafts`, `safety_alerts`, `appointments`, `family_members`, `health_scores` | Mutable sandbox data | Deleted by `cleanup_demo_session` |
| `document_versions` (`clinical-documents` Storage) | Storage-backed objects | Enqueued in `demo_storage_cleanup_queue` → `SKIP LOCKED` worker (`claim_demo_storage_cleanup`) |
| `emr_versions`, `audit_log` | Immutable clinical/audit provenance | **Preserved** (`approved_immutable` & hash chain intact) |
| `patients` (`demo_workspace_id IS NULL`), `workspaces` (`10000000-...-0001`) | Shared synthetic baseline | **Protected** (`trg_protect_baseline_*` raises `BASELINE_DEMO_IMMUTABLE`) |
| `demo_sessions`, `demo_storage_cleanup_queue` | Lifecycle metadata / auditability | Retained (`cleaned` / `cleanup_failed` tombstone) |

---

## 4. Speech vs Upload Lifecycle States

- **`speech_operations.status`:** `admitted`, `transmitting`, `responded`, `saved`, `unavailable`, `cancelled`, `rejected`, `stale`, `outcome_unknown`. Reset/cleanup guards block on `admitted`, `transmitting`, `responded`, `outcome_unknown`.
- **`upload_operations.state`:** `reserved`, `stored`, `committed`, `cleaning`, `cleaned`. Reset/cleanup guards block on `reserved`, `stored`, `cleaning`.
