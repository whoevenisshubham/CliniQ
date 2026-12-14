# 06 — CLINIQ+ V2 Feature Traceability & Execution Progress

**Last Updated:** 2026-12-14 (M3 Complete — Full CliniQ+ Frontend Restoration & Realtime Clinic Command Center)
**Current Branch:** `codex/v2-containment` (`b8f3d4e` + M3 commit)
**Canonical Plan:** [00_MASTER_PROJECT_PLAN.md](00_MASTER_PROJECT_PLAN.md)
**Runbook & Prompts:** [05_EXECUTION_ROADMAP_AND_GOAL_PROMPTS.md](05_EXECUTION_ROADMAP_AND_GOAL_PROMPTS.md)

---

## 1. Execution Milestone Tracker

| Milestone | Status | Summary | Verification Evidence |
|---|---|---|---|
| **M0 — Baseline & Architecture Lock** | **DONE** | Full audit of CliniQ `codex/v2-containment` (`7818207`), `origin/main` (`d2fadb6`), and MediFlow (`047d466`); created `AGENTS.md` and `docs/project/00..06`; zero `src/` or `supabase/` edits | `npm run typecheck` (exit 0), `npm run build` (exit 0, `46/46` static pages) |
| **M1 — Backend Foundation & API Restoration** | **DONE** | Installed `zod`; added additive migrations `202612140001_unblock_and_upgrades.sql` & `202612140002_rich_portfolio_seed.sql` + `scripts/seed-rich-demo.mjs` (`seed:demo`); removed artificial 1-shot lockouts in speech/AI/OCR while preserving bounds; added `queue-broadcast.ts` + `GET /api/queue/stream`; unblocked & implemented all 23 contained routes + `GET /api/doctor/overview` + `GET /api/billing` | `npm run typecheck` & `npm run build` verified after final edits (live DB/provider runtime pending `.env.local`) |
| **M2 — Flagship Live Consultation Engine** | **DONE** | Applied M1 preflight fixes (`admin/users` `care_relationships`, `emr` `unlocked_fields` & `expected_revision`, `consultations` error checks, `patient-bot` fallback logging); ported MediFlow domain logic (`delta-prompt`, `merge`, `safety-rules`, `follow-up`); added `GET /api/icd/search` + `ICD10Search`, `POST /api/stt/token`, `POST /api/transcripts/upsert`, `useScribeStream`, `POST /api/consultations/[id]/agents/stream`, `POST /api/clinical/[id]/approve`, `AgentPipelineStrip`, `ClinicalRadar`, `RevisionDiffDrawer`; upgraded `ActiveConsultationClient`, `LiveTranscriptPanel`, `PatientSummaryPanel` (TTS), and `/consultations` doctor view | `npm run typecheck` (exit 0), `npm run build` (exit 0, `51/51` pages compiled; live STT/AI/DB runtime pending `.env.local`) |
| **M3 — Full CliniQ+ Frontend Restoration** | **DONE** | Closed all M2 preflight conditions (`approve` hashAuditEntry + `sequence_no`, `emr` `RevisionDiffEntry`, `ActiveConsultationClient` responsive grid + `revision`/`field_provenance`, `transcripts/upsert` `updated_by`, `useScribeStream` WebM guard & `onclose` fallback); created `useClinicRealtime.ts` (Broadcast + `/api/queue/stream` SSE); retired `RoleHomePage` / `WorkspaceAdministration` / redirects across Doctor, Billing, Receptionist, Patient (6 screens), Admin (6 screens), and Research (4 views); restored `origin/main` `SafetyAlertsClient` & `ResearchDashboardClient`; removed all `MOCK_*` arrays; updated `AppSidebar` and added collapsible Quick Synthetic Demo Sign-In on `/login` | `npm run typecheck` (exit 0), `npm run build` (exit 0, `51/51` pages), grep confirms zero `MOCK_` constants or stub renders on primary role routes |
| **M4 — Distinctive Product Differentiators** | **PENDING** | `PatientDigitalTwin` (`FlashbackCard` + `FamilyHealthGraph` + Recharts), `ClinicalCommandPalette` (`Cmd+K` + Jan Aushadhi -> Billing), QR-verified A4 Rx + `/verify/[hash]`, Hybrid RAG + `DocumentJumpPreview` PDF page jump | Pending M4 execution |
| **M5 — Integration, Polish & Presentation** | **PENDING** | Dark/light theme contrast & `<1024px` responsive QA, `.env.example` audit, portfolio `README.md`, targeted walkthrough | Pending M5 execution |

---

## 2. End-to-End Feature Traceability Matrix (UI -> API -> Service -> DB)

| Area | Feature / Capability | Frontend UI (Target / Current State) | API Routes | Domain / Server Services | Database Tables & RPCs | Milestone & Status |
|---|---|---|---|---|---|---|
| **A.1** | Doctor Dashboard & Clinical KPIs | `DoctorDashboardClient.tsx` + `TriagePanel.tsx` + `FlashbackCard.tsx` + `FamilyHealthGraph.tsx` + `ProtocolCreditBadge.tsx` *(currently bypassed by `RoleHome` on `/doctor`)* | `GET /api/doctor/overview` *(New)*, `GET/POST/PATCH /api/queue`, `POST /api/consultations`, `GET /api/safety` | `clinical/service.ts`, `scheduling/service.ts`, `queue-broadcast.ts` | `consultations`, `emr_versions`, `patient_queue`, `appointments`, `safety_alerts`, `family_members`, `billing_drafts` | M1 (API) -> M3 (UI) |
| **A.2** | Doctor Patient Directory & Drawer | `PatientsClient.tsx` *(currently `0` page refs; uses `MOCK_PATIENTS`)* | `GET/POST /api/patients`, `GET/PATCH /api/patients/[id]/profile` | `resolvePrincipal()`, patient aggregation queries | `patients`, `users`, `care_relationships`, `consultations`, `appointments`, `emr_versions` | M1 (API) -> M3 (UI) |
| **A.3** | EMR Records Explorer & A4 Print | `EMRRecordsClient.tsx` *(currently `0` refs; `/doctor/emr` redirects)* | `GET /api/consultations`, `GET /api/clinical/[id]`, `GET /api/clinical/approved/[id]` | `clinical/service.ts`, `approved-report.ts` | `consultations`, `clinical_drafts`, `emr_versions`, `audit_log` | M1 -> M3 |
| **A.4** | Clinical Safety Alerts Explorer | `SafetyAlertsClient.tsx` *(restore rich `origin/main` explorer; stripped `619` lines in `7818207`)* | `GET/POST/PATCH /api/safety`, `POST /api/safety/live`, `/api/clinical/[id]/safety` | `safety-rules.ts` (MediFlow cross-allergy + CliniQ DDI), `clinical/safety.ts` | `safety_alerts`, `patients.allergies`, `clinical_drafts`, `private.safety_reviews` | M1 -> M2 -> M3 |
| **A.5** | Doctor Billing & Jan Aushadhi Ledger | `BillingClient.tsx` *(currently `0` refs; `/billing` uses `BillingWorkspace`)* | `GET /api/billing` *(New)*, `GET/POST/PATCH /api/consultations/[id]/billing` | `billing-engine.ts`, `jan-aushadhi.ts`, `illustrative_billing_review` | `billing_drafts` (+ M1 payment columns), `illustrative_tariffs`, `prescriptions` | M1 -> M3 |
| **A.6** | Receptionist Front Desk & Triage | `ReceptionistDashboardClient.tsx` *(currently `0` refs; `/receptionist` redirects to `/care`; hardcodes `demo-doctor-001` & mock arrays)* | `GET/POST/PATCH /api/queue` (`?include=doctors` + flat/typed vitals), `GET/POST /api/patients`, `GET /api/queue/stream` | `scheduling/service.ts`, `queue-broadcast.ts` | `patient_queue`, `queue_vital_events`, `patients`, `care_relationships`, `users` (UUID doctors) | M1 -> M3 |
| **A.7** | Patient Portal (Dashboard, Reports, Rx, Appointments, Account) | `PatientDashboardClient`, `PatientReportsClient` (+ V2 doc grants), `PatientPrescriptionsClient`, `PatientAppointmentsClient`, `PatientAccountClient` *(all 5 bypassed in V2)* | `/api/patients/[id]/{profile,consultations,prescriptions,appointments}`, `/api/continuity`, `/api/account`, `/api/family`, `/api/documents`, `/api/prescription-scan` | `continuity/service.ts`, `documents/service.ts`, `ocr/service.ts` | `patients`, `emr_versions`, `prescriptions`, `medication_schedules`, `adherence_events`, `appointments`, `patient_queue`, `family_members`, `documents` | M1 -> M3 |
| **A.8** | Admin Console (6 Screens) | `Admin{Dashboard,Consultations,Users,Audit,Analytics,Settings}Client` *(bypassed by `WorkspaceAdministration`)* | `GET /api/admin/{analytics,consultations}`, `GET/PATCH /api/admin/users`, `GET/POST /api/audit`, `/api/workspace-admin` | `administration/service.ts`, `audit-chain.ts` | `users`, `workspace_memberships`, `consultations`, `emr_versions`, `emr_entries`, `billing_drafts`, `safety_alerts`, `audit_log` | M1 -> M3 |
| **A.9** | Research Workbench (4 Views) | `ResearchDashboardClient.tsx` *(restore rich `origin/main` 4-view Recharts explorer; replace fake HIPAA text with de-identified synthetic notice)* | `GET /api/research`, `POST /api/research/consent` | `research/service.ts`, `epidemiology.ts` | `data_consents`, `consultations`, `emr_versions`, `patients` (anonymized aggregates) | M3 |
| **B.1** | Live Dual-Mode Audio STT | `LiveTranscriptPanel.tsx` + `ActiveConsultationClient.tsx` + `useScribeStream.ts` *(New)* | `WS /api/clinical/[id]/speech/live`, `POST /api/stt/token` *(New)*, `POST /api/transcribe`, `POST /api/transcripts/upsert` *(New)* | `speech/{transport,stream,incremental}.ts`, `medical-hints.ts` | `clinical_segments` (`sequence`, `speaker`, `language`, `start_ms`, `end_ms`) | M1 (unblock) -> M2 |
| **B.2** | Incremental Delta EMR & Locking | `ActiveConsultationClient.tsx` + `RevisionDiffDrawer.tsx` *(New)* + `ICD10Search.tsx` *(New)* | `POST /api/consultations/[id]/agents/stream`, `PATCH /api/consultations/[id]/emr`, `GET /api/icd/search` | MediFlow `delta-prompt.ts`, `merge.ts`, `normalizeMedications.ts`, `follow-up.ts` | `clinical_drafts` (8-key `snapshot` preserved + dedicated `icd_codes`, `field_provenance`, `revision_diff_log`) | M1 (columns) -> M2 |
| **B.3** | 3-Stage SSE AI Pipeline & Clinical Radar | `AgentPipelineStrip.tsx` *(New)*, `ClinicalRadar.tsx` *(New)*, `PatientSummaryPanel.tsx` (Web Speech TTS) | `POST /api/consultations/[id]/agents/stream` (SSE: `agent_status`, `scribe_delta`, `safety_result`, `translator_result`, `done`), `POST /api/clinical/[id]/approve` | Groq `llama-3.3-70b-versatile` + `safety-rules.ts` | `clinical_drafts` (`gap_prompts`, `vernacular_summary`, `follow_up_due_at`), `safety_alerts`, `emr_versions`, `prescriptions`, `audit_log` | M2 |
| **B.4** | Consultation Support Panels | `DrugCostPanel`, `LiveBillingPanel`, `ConsentRecorder`, `AuditTrailPanel`, `RuralModeIndicator`, `SafetyAlertModal` | `/api/consultations/[id]/{billing,prescriptions}`, `/api/consent`, `/api/audit`, `/api/safety/live` | `jan-aushadhi.ts`, `billing-engine.ts`, `audit-chain.ts`, `offline-queue.ts` | `prescriptions`, `billing_drafts`, `consent_records`, `audit_log`, `safety_alerts` | M1 -> M2 |
| **C** | Realtime Clinic Command Center | `useClinicRealtime.ts` *(New)* inside Receptionist, Doctor & Patient Appointment views | `GET /api/queue`, `GET /api/queue/stream` *(New SSE fallback)* | `queue-broadcast.ts` (`admin.channel('clinic-queue:' + wid)`) | `patient_queue`, `queue_vital_events`, `appointments` *(Zero PHI in broadcast payloads)* | M1 -> M3 |
| **D** | Patient Digital Twin | `PatientDigitalTwin.tsx` (`FlashbackCard` + `FamilyHealthGraph` + Recharts longitudinal line charts) | `GET /api/patients/[id]/consultations`, `GET /api/family`, `GET /api/clinical/approved/[id]` | `clinical/service.ts` | `emr_versions`, `prescriptions`, `family_members`, `documents` | M4 |
| **E** | `Cmd+K` Clinical Command Palette | `ClinicalCommandPalette.tsx` *(New)* inside `DashboardShell` | `GET /api/patients`, `GET /api/icd/search` | `jan-aushadhi.ts`, `billing-engine.ts`, `useConsultationStore` | `patients`, `clinical_drafts`, `billing_drafts` | M2 (ICD) -> M4 |
| **F** | QR-Verified Prescriptions | `approved-report.ts` QR DataURL + `/verify/[hash]` (`src/app/verify/[hash]/page.tsx`) | `GET /api/verify/[hash]`, `POST /api/clinical/[id]/approve` | `audit-chain.ts`, `approved-report.ts`, `qrcode` | `emr_versions` (`verification_hash`, `audit_chain_prev` via `BEFORE INSERT` trigger `trg_emr_version_prepare_seal`), `audit_log` | M1 (trigger) -> M4 |
| **G** | Hybrid RAG + PDF Page Jump | `PatientChatClient.tsx` + `DocumentJumpPreview.tsx` *(New 45% split-pane `pdfjs-dist` canvas)* | `POST /api/patient-bot`, `GET /api/documents/[id]/content` | Hybrid `match_patient_knowledge` + Groq citations + `documents/content.ts` | `document_chunks` (`embedding vector(384)`, `search_tsv`, `pg_trgm`), `emr_versions` | M1 (RPC) -> M4 |
| **H** | Private Documents & Vision OCR | `PatientReportsClient.tsx` + V2 upload/grant/revoke + `DocumentWorkspace.tsx` helpers | `/api/documents`, `/api/documents/[id]{,/content,/ocr,/ocr/page}`, `POST /api/prescription-scan` | `documents/{service,parser,content}.ts`, `ocr/{provider,service}.ts` (`meta-llama/llama-4-scout-17b-16e-instruct`) | `documents`, `document_versions`, `document_grants`, `document_chunks`, `document_jobs` (`clinical-documents` bucket) | Preserved + M1 -> M3 |

---

## 3. Verified vs Unverified Status Ledger (Honest Evidence Record)

### 3.1 Directly Verified in M0
- **Git Baseline:** Checked `codex/v2-containment` at `7818207`, `origin/main` at `d2fadb6`, `mediflow` clone at `047d466`. Confirmed untracked `docs/architecture/` preserved untouched.
- **TypeScript & Production Build:** Ran `npm run typecheck` (`exit 0`) and `npm run build` (`exit 0`, `46/46` static pages compiled with Next `16.1.6 --webpack`).
- **Static Code & SQL Audit:** Verified all 23 `containLegacyRoute` wrappers, `clinical_drafts.snapshot` 8-key validator, `approved_immutable` `BEFORE UPDATE/DELETE` trigger on `emr_versions`, `httpOnly` auth cookies + revoked `anon` reads on `patient_queue`, missing `zod`/`qrcode` packages in `package.json`, and 17+ bypassed CliniQ+ UI clients.
- **Documentation Suite:** Created `AGENTS.md` and `docs/project/00`..`06`. Zero `src/` or `supabase/` edits made.

### 3.2 Directly Verified in M2
- **M1 Pre-flight Fixes:** Verified `admin/users` patient `care_relationships` grant, `consultations/[id]/emr` `unlocked_fields` + `expected_revision` 409 conflict guard + error checking, `consultations` insert error checking, and `patient-bot` `ragRes.error` logging + scoped fallback.
- **TypeScript & Production Build:** Ran `npm run typecheck` (`exit 0`) and `npm run build` (`exit 0`, `51/51` static pages compiled with Next `16.1.6 --webpack`), verifying all new API routes (`/api/stt/token`, `/api/transcripts/upsert`, `/api/icd/search`, `/api/consultations/[id]/agents/stream`, `/api/clinical/[id]/approve`) and client components cleanly.

### 3.3 Directly Verified in M3
- **M2 Condition Closures:** Verified `approve/route.ts` `hashAuditEntry` + `sequence_no` + `workspace_id`, `consultations/[id]/emr` `RevisionDiffEntry` items, `RevisionDiffDrawer` defensive `diff.field`, `ActiveConsultationClient` `json.emr`/`json.draft` parsing + responsive `<1024px` stack, `transcripts/upsert` `updated_by`, and `useScribeStream` `MediaRecorder.isTypeSupported("audio/webm")` + `ws.onclose` chunked fallback.
- **Zero Mocks / Zero Stub Routes:** Verified via `Select-String` that zero `MOCK_` constants remain in `src/components/**/*.tsx` and zero `RoleHomePage`, `WorkspaceAdministration`, `AdministrationPage`, or `ResearchPage` stub renders remain on primary role routes.
- **TypeScript & Production Build:** Ran `npm run typecheck` (`exit 0`) and `npm run build` (`exit 0`, `51/51` static pages compiled with Next `16.1.6 --webpack`).

### 3.4 Unverified / Credential-Gated Runtime Dependencies
- **Live External Providers (Credential-Gated):** `.env.local` is absent locally. Live Deepgram Nova-3 WS streaming/tokens, Groq `llama-3.3-70b-versatile` extraction/translation, Groq `llama-4-scout` Vision OCR, and live Supabase RPC/DB persistence & Realtime Broadcast have **NOT** been executed against live endpoints yet.
- **Database Execution:** Additive migrations (`202612140001`, `202612140002`) and `scripts/seed-rich-demo.mjs` remain ready for live Supabase application once `.env.local` and Supabase credentials are supplied.

---

## 4. Active Blockers & Technical Constraints (Entering M4)

1. **Missing `.env.local` for Live Provider / DB Runtime Tests:** Builds and typechecks pass without it, and UI/API layers degrade gracefully when keys are absent, but live DB seeding and STT/AI/Realtime smoke tests require `.env.local`.
2. **Missing `qrcode` Dependencies in `package.json`:** `zod` installed in M1; `qrcode` + `@types/qrcode` remain for M4 (`/verify/[hash]` QR prescriptions).

---

## 5. Immediate Next Action

Execute **Milestone 4 (M4 — Distinctive Product Differentiators: `PatientDigitalTwin`, `Cmd+K` Command Palette, QR Prescriptions `/verify/[hash]`, Hybrid RAG + PDF Page Jump)** using the `/goal` prompt in [05_EXECUTION_ROADMAP_AND_GOAL_PROMPTS.md](05_EXECUTION_ROADMAP_AND_GOAL_PROMPTS.md).
