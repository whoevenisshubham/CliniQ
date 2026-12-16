# 03 — CLINIQ+ V2 Low-Level Design: Backend APIs & AI Pipeline

**Parent Plan:** [00_MASTER_PROJECT_PLAN.md](00_MASTER_PROJECT_PLAN.md)
**Scope:** Canonical API contracts, de-bloating the 23 contained endpoints, dual-mode Deepgram STT, MediFlow domain ports, 3-Agent SSE orchestrator, Hybrid RAG, QR verification, and Realtime Broadcast.

---

## 1. Canonical API Inventory & Migration Map

### 1.1 Existing V2 APIs Retained (Auth, Documents, Core Clinical)
- `/api/auth/{login,logout,google}`, `/api/me`, `/api/build`
- `/api/clinical` (`GET` listing, `POST` `clinical_mutate`), `/api/clinical/[id]` (`GET` detail / `?revisionOnly=true`), `/api/clinical/approved/[id]` (A4 HTML print), `/api/clinical/proposals/[id]{,/rebase}`, `/api/clinical/[id]/{correction,extract,safety,speech,speech/live,speech/readiness}`
- `/api/documents`, `/api/documents/[id]{,/content,/versions,/recover,/ocr,/ocr/page}`, `/api/documents/providers`
- `/api/care`, `/api/continuity`, `/api/billing/[id]`, `/api/account`, `/api/workspace-admin`, `/api/research`, `/api/research/consent`, `/api/ai/threads{,/[id]}`, `/api/jobs/[id]`, `/api/internal/document-worker`

### 1.2 All 23 Contained Legacy Routes (`containLegacyRoute`) — Unblock & Implement
| Route | Methods | Principal Role | Backing Tables / Service |
|---|---|---|---|
| `/api/consultations` | `GET`, `POST`, `PATCH` | `doctor`, `patient` | `consultations`, `clinical_drafts`, `emr_versions`, `audit_log` |
| `/api/consultations/[id]/emr` | `GET`, `POST`, `PATCH` | `doctor` | `clinical_drafts` (updates `snapshot`, `icd_codes`, `field_provenance` marking `lockedByClinician: true`, `revision_diff_log`) |
| `/api/consultations/[id]/prescriptions` | `GET`, `POST` | `doctor` | `prescriptions` enriched with `lookupDrug()` (`jan-aushadhi.ts`) |
| `/api/consultations/[id]/billing` | `GET`, `POST`, `PATCH` | `doctor` | `billing_drafts` + `illustrative_tariffs` (rupees + paise sync) |
| `/api/extract` | `POST` | `doctor` | Groq `llama-3.3-70b-versatile` full extraction fallback + `applyClinicalDelta` |
| `/api/transcribe` | `POST` | `doctor` | Deepgram REST (`nova-3-medical`, `multi`) audio chunk fallback + `clinical_segments` insert |
| `/api/safety` | `GET`, `POST`, `PATCH` | `doctor` | `safety_alerts` + `safety-rules.ts` + clinician acknowledgement with override reason |
| `/api/safety/live` | `POST` | `doctor` | Stateless real-time medication/allergy scan during speech |
| `/api/audit` | `GET`, `POST` | `doctor`, `admin` | `audit_log` (`?consultationId=all` or specific ID) + `verifyChain()` |
| `/api/consent` | `GET`, `POST` | `doctor`, `patient` | `consent_records` + `consultations.consent_recorded` |
| `/api/patients` | `GET`, `POST` | `doctor`, `receptionist`, `admin` | `patients` (computed `age`, `last_visit`, `total_visits`, `latest_vitals`, `upcoming_appointment`, `risk_level`) + walk-in create (`user_id=NULL` + `care_relationships`) |
| `/api/patients/[id]/profile` | `GET`, `PATCH` | `patient`, `doctor`, `receptionist` | `patients`, `users` |
| `/api/patients/[id]/consultations` | `GET` | `patient`, `doctor` | Approved `emr_versions` joined with `consultations` (never exposes unapproved drafts to patient) |
| `/api/patients/[id]/prescriptions` | `GET` | `patient`, `doctor` | `prescriptions` + `jan-aushadhi.ts` + computed adherence `%` from `adherence_events` |
| `/api/patients/[id]/appointments` | `GET`, `POST`, `PATCH` | `patient`, `receptionist`, `doctor` | `appointments` + live `patient_queue` waiting-room position |
| `/api/family` | `GET`, `POST`, `PATCH`, `DELETE` | `patient`, `doctor` | `family_members` tree CRUD (enforces `check_family_parent` depth/cycle check) |
| `/api/patient-bot` | `POST` | `patient`, `doctor` | **Hybrid RAG** (`match_patient_knowledge` + Groq grounded citations) |
| `/api/patient-summary` | `POST` | `doctor`, `patient` | Groq vernacular summary (`en`/`hi`/`hinglish`) saved to `clinical_drafts.vernacular_summary` |
| `/api/prescription-scan` | `POST` | `patient`, `doctor` | Groq Vision OCR (`meta-llama/llama-4-scout-17b-16e-instruct` + `OCR_VISION_MODEL` fallback) |
| `/api/queue` | `GET`, `POST`, `PATCH` | `receptionist`, `doctor` | `patient_queue` + `?include=doctors` + flat/typed vitals normalization + `broadcastQueueChange()` |
| `/api/admin/analytics` | `GET` | `admin` | Real counts across `consultations`, `emr_versions` + `emr_entries` (diagnoses), `billing_drafts`, `safety_alerts`, `users` |
| `/api/admin/consultations` | `GET` | `admin` | Workspace consultations metadata (no private clinical draft text exposed unnecessarily) |
| `/api/admin/users` | `GET`, `PATCH` | `admin` | `users` + `workspace_memberships` status toggle (self-deactivation forbidden) |

### 1.3 New Upgrade APIs (M1–M4)
- `GET /api/doctor/overview` — Doctor dashboard KPIs, active queue, alerts, `FlashbackCard` summary.
- `POST /api/stt/token` & `POST /api/transcripts/upsert` — Local `next dev` live Deepgram fallback & idempotent segment upsert.
- `POST /api/consultations/[id]/agents/stream` — 3-Stage SSE AI Pipeline (`Scribe` → `Safety` → `Vernacular Translator`).
- `POST /api/clinical/[id]/approve` — Atomic encounter finalization + `emr_versions` QR seal + `prescriptions` + queue completion + Realtime broadcast.
- `GET /api/icd/search` — Local OPD codes + NIH Clinical Tables ICD-10-CM API.
- `GET /api/verify/[hash]` — Public non-PHI SHA-256 prescription integrity verification.
- `GET /api/queue/stream` — SSE fallback stream for Realtime queue notifications.
- `GET /api/billing` — Workspace billing ledger list for `BillingClient`.

---

## 2. Removing Artificial Provider & Speech Lockouts

1. **`src/lib/server/speech/transport.ts`**:
   - Default `speechConfiguration()` to `{ provider: 'deepgram', model: process.env.AI_SPEECH_MODEL || 'nova-3-medical', language: process.env.AI_SPEECH_LANGUAGE || 'multi' }` whenever `DEEPGRAM_API_KEY` is configured. Remove `SPEECH_ENABLED` / `SPEECH_PROVIDER_VERIFIED` / `LIVE_SPEECH_AUTHORIZATION_REF` false lockouts.
2. **`src/lib/server/speech/stream.ts` & `src/app/api/clinical/[id]/speech/live/route.ts`**:
   - Bypass `speech_allowances` 1-shot lockouts and `demo_closed` auto-kill switches; retain `resolvePrincipal()`, ownership verification, bounded stream ceiling (`<= 300_000 ms`), and DB persistence into `clinical_segments`.
3. **`src/lib/server/ai/{provider,runner,clinical-meaning}.ts` & `src/lib/server/ocr/provider.ts`**:
   - Enable Groq (`llama-3.3-70b-versatile`) and Vision OCR (`meta-llama/llama-4-scout-17b-16e-instruct` fallback `OCR_VISION_MODEL`) whenever `GROQ_API_KEY` is configured; drop `provider_allowances`, `LIVE_AI_CONSULTATION_ID`, and `LIVE_AI_SOURCE_SEGMENT_ID` pins.
   - Replace `clinical-meaning.ts` brittle throws (`SOURCE_QUOTE_FIDELITY`, `UNSUPPORTED_PARAPHRASE`, `ASSESSMENT_NOT_CLINICIAN_STATED`, `NEW_PRESCRIPTION_CONTEXT_REQUIRED`) with Zod shape checks + MediFlow delta merge + soft provenance matching.

---

## 3. Dual-Mode Live STT Transport

1. **Vercel WS Relay (`WS /api/clinical/[id]/speech/live`)**: Streams binary PCM16 (`16kHz`) → Deepgram WS (`nova-3-medical`, `multi`/`hi`, `keyterm` hints from `medical-hints.ts`), inserts `clinical_segments` on `is_final`, emits `{ type: 'interim' | 'final' | 'checkpoint' }`.
2. **Local `next dev` Fallback (`POST /api/stt/token` + `POST /api/transcripts/upsert`)**:
   - If browser WS upgrade to `/api/clinical/[id]/speech/live` fails within `2000ms`, client calls `POST /api/stt/token`.
   - If `DEEPGRAM_PROJECT_ID` is configured, server mints a 60s temporary Deepgram key (`POST https://api.deepgram.com/v1/projects/${pid}/keys`, `time_to_live_in_seconds: 60`) and returns `{ mode: 'direct_ws', token }` (exact MediFlow `useSTT.ts` subprotocol pattern); finals persist via `POST /api/transcripts/upsert`.
   - Otherwise returns `{ mode: 'chunked' }`, and client posts 2.5s audio blobs to `POST /api/transcribe`.

---

## 4. MediFlow Ports & 3-Stage SSE AI Pipeline

### 4.1 Ported Domain Modules (`src/lib/clinical/`)
- **`delta-prompt.ts`** (from MediFlow `extractDeltaPrompt.ts`): Emits `{ operations, gap_prompts, resolved_gap_ids, icd_suggestions }` with fragmented medication assembly, ORS regimen preservation, explicit negation exclusion from `symptoms`, existing vs new prescription separation, and self-correction handling.
- **`merge.ts`** (from MediFlow `merge.ts` + `normalizeMedications.ts`):
  * Enforces **Clinician-Lock Guard**: if `field_provenance[topField]?.lockedByClinician === true`, AI never overwrites `snapshot[topField]`; logs conflict in `revision_diff_log`.
  * Maps dot-paths (`vitals.bp_systolic`, `vitals.pulse_rate` → `'heart_rate'`, `vitals.spo2`, `vitals.temperature`) cleanly into V2's typed `ClinicalSnapshot.vitals[]` with exact units (`mmHg`, `bpm`, `°C`/`°F`, `%`, `kg`, `cm`) so `validate_clinical_snapshot` always succeeds.
  * Merges partial medication deltas by stable `id` without dropping previously stated dose/frequency/duration/route.
- **`safety-rules.ts`** (MediFlow `allergyMedicationCheck.ts` + CliniQ `safety-guard.ts`): Class cross-reactivity (`Penicillin/Beta-lactam`, `Sulfa`, `Aspirin/NSAID`, `Opioid`, `Metronidazole`), 15 drug-drug interactions, and dosage/age rules.
- **`follow-up.ts`** (from MediFlow `ConsultationWorkspace.tsx`): `inferFollowUpFromTranscript()` for Hindi/Hinglish/English.

### 4.2 SSE Protocol (`POST /api/consultations/[id]/agents/stream`)
- **Request:** `{ segmentIds: string[], mode: 'incremental' | 'finalize' | 'translate_only', targetLanguage?: 'en'|'hi'|'hinglish' }`
- **SSE Events:**
  1. `event: agent_status` → `{ agent: 'scribe' | 'safety' | 'translator', state: 'running' | 'done' | 'skipped' | 'error', detail?: string }`
  2. `event: scribe_delta` → `{ revision, snapshot, icd_codes, field_provenance, gap_prompts, diff_entry, locked_conflicts }`
  3. `event: safety_result` → `{ alerts: SafetyAlert[] }`
  4. `event: translator_result` → `{ vernacular_summary: { language, headline, summary, medication_schedule, warning_signs, follow_up, generated_at } }`
  5. `event: done` → `{ ok: true }`

---

## 5. Hybrid RAG, QR Verification & Realtime Broadcast

- **Hybrid RAG (`POST /api/patient-bot`):** Calls `match_patient_knowledge(patient_id, query, embedding?, 8)` returning ranked chunks from both `document_chunks` and `emr_versions`. Passes `[SRC-1]..[SRC-8]` to Groq `llama-3.3-70b-versatile` (`temperature: 0.2`) and returns `{ reply, citations: [{ ref, sourceId, sourceType, title, page, excerpt }] }`. Lexical FTS + `pg_trgm` works identically even when no embedding provider key exists.
- **QR Verification (`POST /api/clinical/[id]/approve` & `GET /api/verify/[hash]`):** Inserts `emr_versions` (trigger `trg_emr_version_prepare_seal` sets `verification_hash`), writes `prescriptions`, updates `patient_queue` to `completed`, fires `broadcastQueueChange()`, and returns `{ approvedVersionId, verificationHash }`. `GET /api/verify/[hash]` exposes only `{ valid, versionId, reviewedAt, clinicianName, clinicName, diagnosisCount, medicationCount, hashPrefix, chainIntact }` (zero PHI).
- **Realtime Broadcast (`src/lib/server/realtime/queue-broadcast.ts`):** Publishes non-PHI `{ type, queueId, status, priority, at }` via `admin.channel('clinic-queue:' + workspaceId).send({ type: 'broadcast', event: 'clinic_event', payload })` + notifies `/api/queue/stream` SSE listeners.
- **Queue Vitals Adapter (`/api/queue`):** Accepts BOTH `ReceptionistDashboardClient` flat keys (`{ bp_systolic, bp_diastolic, heart_rate, temperature, spo2, weight }`, normalizing `°F` > 50 to `°C`) AND typed `{ value, unit }` objects, persisting to `patient_queue.vitals_recorded` and `queue_vital_events`.
