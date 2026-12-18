# 05 — CLINIQ+ V2 Execution Roadmap & Autonomous `/goal` Prompts

**Parent Plan:** [00_MASTER_PROJECT_PLAN.md](00_MASTER_PROJECT_PLAN.md)
**Operating Standard:** Each milestone (M1–M5) is a complete vertical slice designed for a 1–2 hour autonomous coding session with minimal token burn.

---

## 0. Model-Power & Token Optimization Matrix

| Milestone | Scope Summary | Recommended Hydrogen / Model Power | Verification Gate (No Broad Vitest Sweeps) |
|---|---|---|---|
| **M1** | Unblock 23 contained APIs, strip lockouts, additive migrations (`202612140001`, `202612140002`), rich seed | **Standard / Medium** | `npm run typecheck` + `npm run build` |
| **M2** | Dual-mode STT, MediFlow delta EMR + safety + ICD-10, 3-Agent SSE, Radar, Cross-Highlight, Git Diffs, TTS | **High / Frontier** | `npm run typecheck` + `npm run build` + API smoke check |
| **M3** | Restore ALL rich CliniQ+ screens (`origin/main` + unused components), strip `MOCK_*`, wire Realtime Broadcast | **Standard / Medium** | `npm run typecheck` + `npm run build` |
| **M4** | Digital Twin Timeline, `Cmd+K` Palette, QR-Verified Rx (`/verify/[hash]`), Hybrid RAG Split-Pane PDF Jump | **High / Frontier** | `npm run typecheck` + `npm run build` + API smoke check |
| **M5** | Dark/light & responsive polish, `.env.example`, `README.md`, targeted walkthrough & final verification | **Light / Fast** | `npm run lint` + `npm run typecheck` + `npm run build` |

---

## Milestone 1 — Backend Foundation, Schema & API Restoration

### Specification
- **Objective:** Eliminate `503 WORKFLOW_NOT_READY` containment stubs, remove 1-shot speech/AI deadlocks, deploy additive DB upgrades (`pgvector`, `pg_trgm`, `emr_versions` `BEFORE INSERT` seal trigger, `clinical_drafts` metadata columns, rich synthetic seed), and establish canonical APIs for every CliniQ+ screen.
- **Dependencies:** M0 complete.
- **Relevant Existing Files:** `src/lib/server/containment.ts`, `src/lib/server/auth/context.ts`, `src/lib/server/speech/{stream,transport,incremental}.ts`, `src/lib/server/ai/{provider,runner,clinical-meaning}.ts`, `src/lib/server/ocr/provider.ts`, `src/app/api/**/*` (23 contained routes), `supabase/migrations/{004,202610230001,202610230003,202610230006}*.sql`.
- **New Files Expected:** `supabase/migrations/202612140001_unblock_and_upgrades.sql`, `supabase/migrations/202612140002_rich_portfolio_seed.sql`, `scripts/seed-rich-demo.mjs`, `src/lib/server/realtime/queue-broadcast.ts`, `src/app/api/doctor/overview/route.ts`, `src/app/api/queue/stream/route.ts`, `src/app/api/billing/route.ts`.
- **DB & API Changes:** Install `zod` if not present. Add `pgvector`, `pg_trgm`, `match_patient_knowledge()`, `trg_emr_version_prepare_seal` (`BEFORE INSERT`), `clinical_drafts` intelligence columns (outside `snapshot`), and `billing_drafts` payment columns. Unblock all 23 contained routes cleanly with `resolvePrincipal()` + Zod.
- **UI Changes:** None (preserved for M2/M3).
- **Implementation Order:** (1) Migrations + `seed-rich-demo.mjs`; (2) Remove speech/AI/OCR lockouts + `clinical-meaning.ts` brittle throws; (3) Add `queue-broadcast.ts`; (4) Unblock 23 routes + `/api/doctor/overview` + `/api/billing`; (5) `typecheck` + `build`.
- **Acceptance Criteria:** Zero files import `containLegacyRoute`; `npm run typecheck` & `npm run build` exit 0.
- **Verification Commands:** `npm run typecheck`, `npm run build`, grep check confirming zero active `containLegacyRoute` handlers.
- **Forbidden:** Modifying historical migrations (`001`..`202610290005`), running full `vitest` suites, simplifying UI screens, or injecting extra keys into `clinical_drafts.snapshot`.
- **Recommended Reasoning Level:** `Standard / Medium`.

### Ready-to-Paste `/goal` Prompt (M1)
```text
/goal Execute Milestone 1 (M1 — Backend Foundation, Additive Schema & API Restoration) in `C:\Users\shubh\Documents\ChatGPT\CliniQ+_v2` on branch `codex/v2-containment`.

Read FIRST (and do not crawl `tests/` or unrelated folders):
- AGENTS.md
- docs/project/00_MASTER_PROJECT_PLAN.md
- docs/project/02_LLD_DATABASE_AND_DOMAIN_MODEL.md
- docs/project/03_LLD_BACKEND_APIS_AND_AI.md
- docs/project/06_FEATURE_TRACEABILITY_AND_PROGRESS.md

Critical Invariants:
1. Preserve `private.validate_clinical_snapshot` exact 8-key `clinical_drafts.snapshot` shape. Store `icd_codes`, `field_provenance`, `gap_prompts`, `revision_diff_log`, `vernacular_summary`, `follow_up_due_at` in dedicated columns.
2. `approved_immutable` trigger forbids `UPDATE` on `emr_versions`. Use `BEFORE INSERT` trigger `trg_emr_version_prepare_seal` (`private.prepare_emr_version_seal()`) as specified in `02_LLD_DATABASE_AND_DOMAIN_MODEL.md`.
3. Never modify historical migrations (`001`..`202610290005`). Keep `main` untouched.
4. Token optimization: Do NOT run `vitest` unit/integration suites. Verify ONLY with `npm run typecheck` and `npm run build`.

Implement in Order:
1. Install `zod` (`npm install zod`) if not already in `package.json`.
2. Create `supabase/migrations/202612140001_unblock_and_upgrades.sql` matching the exact DDL in `02_LLD_DATABASE_AND_DOMAIN_MODEL.md` (`pgvector`, `pg_trgm`, `document_chunks.embedding` + `search_tsv`, `clinical_drafts` + `emr_versions` columns, `trg_emr_version_prepare_seal`, `match_patient_knowledge()`, `billing_drafts` payment fields, `optional_capabilities()`).
3. Create `supabase/migrations/202612140002_rich_portfolio_seed.sql` and `scripts/seed-rich-demo.mjs` (plus `"seed:demo"` npm script) seeding the deterministic synthetic dataset (1 demo workspace, 2 doctors, 1 receptionist, 1 admin, 1 researcher, 6 patients, multi-visit `emr_versions`, active encounters, `family_members`, `patient_queue`, `appointments`, `prescriptions` + `adherence_events`, `safety_alerts`, `documents` + `document_chunks`, `billing_drafts`, `audit_log`).
4. Strip artificial provider lockouts in `src/lib/server/speech/{transport,stream,incremental}.ts`, `src/app/api/clinical/[id]/speech/live/route.ts`, `src/lib/server/ai/{provider,runner,clinical-meaning}.ts`, and `src/lib/server/ocr/provider.ts` per `03_LLD_BACKEND_APIS_AND_AI.md`.
5. Create `src/lib/server/realtime/queue-broadcast.ts` (server-published Supabase Realtime Broadcast + in-memory SSE emitter) and `GET /api/queue/stream`.
6. Remove `containLegacyRoute` from all 23 routes in `src/app/api/**` and implement each cleanly with `resolvePrincipal()`, Zod, and Supabase PostgreSQL (`admin/analytics` reading `emr_versions` + `emr_entries`; `queue` normalizing flat vitals + `?include=doctors`; `prescription-scan` using `meta-llama/llama-4-scout-17b-16e-instruct` with fallback). Add `GET /api/doctor/overview` and `GET /api/billing`.
7. Update `docs/project/06_FEATURE_TRACEABILITY_AND_PROGRESS.md` marking M1 completed items.

Verify: Run `npm run typecheck` and `npm run build`. Report exact changed files, build results, and any remaining runtime credential dependencies.
```

---

## Milestone 2 — Flagship Live Consultation Engine

### Specification
- **Objective:** Deliver the complete MediFlow + CliniQ+ live consultation experience inside the rich multi-panel `ActiveConsultationClient` UI.
- **Dependencies:** M1.
- **Relevant Existing Files:** `src/components/doctor/{ActiveConsultationClient,LiveTranscriptPanel,DrugCostPanel,LiveBillingPanel,AuditTrailPanel,PatientSummaryPanel,ConsentRecorder,SafetyAlertModal}.tsx`, `src/components/shared/RuralModeIndicator.tsx`, `src/app/consultations/page.tsx`, `src/app/doctor/consultation/page.tsx`, `src/lib/clinical/{audio,capture,medical-hints,normalizeMedications,proposals,approved-report}.ts`.
- **New Files Expected:** `src/hooks/useScribeStream.ts`, `src/app/api/stt/token/route.ts`, `src/app/api/transcripts/upsert/route.ts`, `src/app/api/consultations/[id]/agents/stream/route.ts`, `src/app/api/clinical/[id]/approve/route.ts`, `src/app/api/icd/search/route.ts`, `src/lib/clinical/{delta-prompt,merge,safety-rules,follow-up}.ts`, `src/components/doctor/ICD10Search.tsx`, `src/components/consultation/{AgentPipelineStrip,ClinicalRadar,RevisionDiffDrawer}.tsx`.
- **DB/API/UI Changes:** Dual-mode STT (WS relay + `/api/stt/token` + chunked `/api/transcribe`), MediFlow delta merge with `lockedByClinician` protection, 3-stage SSE stream, Clinical Radar auto-dismissing pills, bidirectional Transcript ↔ EMR cross-highlighting, Git-style inline diffs + revision drawer, Web Speech TTS in `PatientSummaryPanel`, and NIH ICD-10 search.
- **Implementation Order:** (1) Port MediFlow `src/lib/clinical/{delta-prompt,merge,safety-rules,follow-up}.ts` + `/api/icd/search`; (2) Build `/api/stt/token`, `/api/transcripts/upsert`, `useScribeStream.ts`; (3) Build `/api/consultations/[id]/agents/stream` + `/api/clinical/[id]/approve`; (4) Build `AgentPipelineStrip`, `ClinicalRadar`, `RevisionDiffDrawer`, `ICD10Search`; (5) Upgrade & connect `ActiveConsultationClient` on `/consultations` & `/doctor/consultation`; (6) `typecheck` + `build`.
- **Acceptance Criteria:** Doctor opens `/consultations` and sees full CliniQ+ multi-panel consultation cockpit with dual-mode STT, 3-Agent SSE strip, Clinical Radar, cross-highlighting, Git diffs, ICD-10 search, DrugCostPanel, LiveBillingPanel, AuditTrailPanel, ConsentRecorder, RuralModeIndicator, and Vernacular TTS.
- **Verification Commands:** `npm run typecheck`, `npm run build`, and route check on `/api/icd/search?q=diabetes`.
- **Forbidden:** Replacing `ActiveConsultationClient` with a simple form, dropping right-side panels, overwriting clinician-locked fields, or running broad Vitest sweeps.
- **Recommended Reasoning Level:** `High / Frontier`.

### Ready-to-Paste `/goal` Prompt (M2)
```text
/goal Execute Milestone 2 (M2 — Flagship Live Consultation Engine) in `C:\Users\shubh\Documents\ChatGPT\CliniQ+_v2` on branch `codex/v2-containment`.

Read FIRST:
- AGENTS.md
- docs/project/03_LLD_BACKEND_APIS_AND_AI.md
- docs/project/04_LLD_FRONTEND_UX_AND_COMPONENTS.md (Section 3.1)
- docs/project/06_FEATURE_TRACEABILITY_AND_PROGRESS.md
- src/components/doctor/ActiveConsultationClient.tsx
- src/components/doctor/LiveTranscriptPanel.tsx
- src/app/consultations/page.tsx
Also inspect MediFlow (`https://github.com/sujitjaju1/mediflow`, branch `code_till_12th_April`) files: `src/hooks/useSTT.ts`, `src/lib/emr/extractDeltaPrompt.ts`, `src/lib/emr/merge.ts`, `src/lib/emr/normalizeMedications.ts`, `src/lib/clinical/allergyMedicationCheck.ts`, `src/components/emr/ICD10Search.tsx`, `app/api/icd/search/route.ts`.

Critical Rules:
1. Restore & elevate CliniQ+'s full rich `ActiveConsultationClient` layout and ALL right-side panels (`SafetyAlertSidebar`, `DrugCostPanel`, `LiveBillingPanel`, `PatientSummaryPanel`, `ConsentRecorder`, `AuditTrailPanel`, `RuralModeIndicator`). Do NOT simplify the UI.
2. Keep `clinical_drafts.snapshot` within its strict 8-key schema; store `icd_codes`, `field_provenance`, `gap_prompts`, `revision_diff_log`, `vernacular_summary` in their M1 columns.
3. Clinician-locked edits (`field_provenance[field].lockedByClinician === true`) MUST NEVER be overwritten by AI deltas.
4. Token optimization: Do NOT run `vitest` sweeps; verify with `npm run typecheck`, `npm run build`, and targeted API check.

Implement in Order:
1. Port MediFlow logic into `src/lib/clinical/{delta-prompt,merge,safety-rules,follow-up}.ts` per `03_LLD_BACKEND_APIS_AND_AI.md` (Section 4.1). Add `GET /api/icd/search` (local common OPD codes + NIH Clinical Tables API) and `src/components/doctor/ICD10Search.tsx`.
2. Implement dual-mode STT: `POST /api/stt/token`, `POST /api/transcripts/upsert`, and `src/hooks/useScribeStream.ts` (WS relay -> 60s Deepgram scoped token WS -> 2.5s chunked `/api/transcribe` fallback; 1200ms single-flight coalesced trigger).
3. Implement `POST /api/consultations/[id]/agents/stream` (SSE events `agent_status`, `scribe_delta`, `safety_result`, `translator_result`, `done`) and `POST /api/clinical/[id]/approve` (finalizing immutable `emr_versions` + `prescriptions` + queue completion + `broadcastQueueChange`).
4. Build `src/components/consultation/{AgentPipelineStrip,ClinicalRadar,RevisionDiffDrawer}.tsx`.
5. Upgrade `ActiveConsultationClient.tsx` + `LiveTranscriptPanel.tsx` + `PatientSummaryPanel.tsx` (bidirectional cross-highlighting + inner transcript scroll, `+ Added` / `~ Updated` / `🔒 Locked` badges, Web Speech TTS `hi-IN`/`en-IN` read-aloud) and mount for doctors on `/consultations` and `/doctor/consultation` (preserving patient approved-record view when `role === 'patient'`).
6. Update `docs/project/06_FEATURE_TRACEABILITY_AND_PROGRESS.md`.

Verify: Run `npm run typecheck` and `npm run build`. Report changed files, build result, and exact verification summary.
```

---

## Milestone 3 — Full CliniQ+ Frontend Restoration & Realtime Command Center

### Specification
- **Objective:** Retire all `RoleHome` / stripped stubs and restore all 18+ original CliniQ+ role screens across Doctor, Receptionist, Patient, Admin, and Research, wired to real Supabase APIs and live Realtime Broadcast updates.
- **Dependencies:** M1, M2.
- **Relevant Existing Files:** `src/app/{doctor,patient,receptionist,admin,research}/**/*.tsx`, `src/components/shared/{AppSidebar,DashboardShell}.tsx`, `src/app/login/page.tsx`, `src/components/doctor/{DoctorDashboardClient,PatientsClient,EMRRecordsClient,BillingClient,TriagePanel,FlashbackCard,FamilyHealthGraph,ProtocolCreditBadge}.tsx`, `src/components/patient/{PatientDashboardClient,PatientReportsClient,PatientPrescriptionsClient,PatientAppointmentsClient,PatientAccountClient}.tsx`, `src/components/receptionist/ReceptionistDashboardClient.tsx`, `src/components/admin/Admin*Client.tsx`, plus `origin/main` `SafetyAlertsClient.tsx` & `ResearchDashboardClient.tsx`.
- **New Files Expected:** `src/hooks/useClinicRealtime.ts`.
- **DB/API/UI Changes:** Every page entry point renders its full CliniQ+ client component; zero `MOCK_*` arrays; Realtime queue/triage/waiting-room sync across Receptionist → Doctor → Patient; collapsible Synthetic Demo Login on `/login`.
- **Implementation Order:** (1) `useClinicRealtime.ts`; (2) Doctor pages (`DoctorDashboard`, `Patients`, `EMRRecords`, `SafetyAlerts` from `origin/main`, `Billing`); (3) Receptionist page + Realtime sync; (4) Patient pages (`Dashboard`, `Reports`, `Prescriptions` + Scan, `Appointments` + Waiting Room, `Account`); (5) Admin (6 pages) + Research (4 views from `origin/main`); (6) `AppSidebar` + `/login`; (7) `typecheck` + `build`.
- **Acceptance Criteria:** Zero `MOCK_*` arrays in active components; zero primary role routes rendering `RoleHome` or `WorkspaceAdministration`; `typecheck` + `build` pass.
- **Verification Commands:** `npm run typecheck`, `npm run build`, grep check for `MOCK_` in active components.
- **Forbidden:** Leaving `RoleHome` on `/doctor` or `/patient`, leaving `/receptionist` redirecting to `/care`, fabricating metrics, or running `vitest` sweeps.
- **Recommended Reasoning Level:** `Standard / Medium`.

### Ready-to-Paste `/goal` Prompt (M3)
```text
/goal Execute Milestone 3 (M3 — Full CliniQ+ Frontend Restoration & Realtime Clinic Command Center) in `C:\Users\shubh\Documents\ChatGPT\CliniQ+_v2` on branch `codex/v2-containment`.

Read FIRST:
- AGENTS.md
- docs/project/04_LLD_FRONTEND_UX_AND_COMPONENTS.md (Sections 1 & 2)
- docs/project/06_FEATURE_TRACEABILITY_AND_PROGRESS.md
- `git show origin/main:src/components/doctor/SafetyAlertsClient.tsx`
- `git show origin/main:src/components/research/ResearchDashboardClient.tsx`

Non-Negotiable Rules:
1. Completely retire `RoleHome.tsx`, `WorkspaceAdministration.tsx`, `CareWorkspace.tsx` redirects, and stripped stubs from ALL primary role pages. Restore the FULL rich CliniQ+ UI breadth.
2. Replace EVERY `MOCK_*` array in every restored screen with real API calls (`GET /api/doctor/overview`, `/api/patients`, `/api/consultations`, `/api/billing`, `/api/safety`, `/api/queue`, `/api/admin/*`, `/api/research`, `/api/patients/[id]/*`, `/api/documents`, `/api/continuity`, `/api/account`, `/api/family`) + clean loading, empty, and error states.
3. Remember `httpOnly` auth cookies block direct browser `postgres_changes` — use Server-Published Supabase Realtime Broadcast (`clinic-queue:{workspaceId}`) + `/api/queue/stream` SSE fallback via `useClinicRealtime.ts`.
4. Token optimization: Do NOT run `vitest` sweeps; verify with `npm run typecheck` and `npm run build`.

Implement in Order:
1. Create `src/hooks/useClinicRealtime.ts` subscribing to `supabaseBrowser.channel('clinic-queue:' + workspaceId)` (`clinic_event` broadcast) with `/api/queue/stream` SSE fallback.
2. Restore & wire Doctor pages: `/doctor` (`DoctorDashboardClient` + `TriagePanel` + `FlashbackCard` + `FamilyHealthGraph` + `ProtocolCreditBadge` + Realtime), `/doctor/patients` (`PatientsClient`), `/doctor/emr` (`EMRRecordsClient`), `/doctor/alerts` (restore `origin/main` `SafetyAlertsClient` wired to `/api/safety`), `/doctor/billing` & `/billing` (`BillingClient`).
3. Restore & wire `/receptionist` (`ReceptionistDashboardClient` directly—remove `/care` redirect, replace hardcoded `DOCTORS` with `GET /api/queue?include=doctors`, wire Realtime).
4. Restore & wire Patient pages: `/patient` (`PatientDashboardClient`—replace static `78/100` score with real adherence & vitals metrics + Vernacular TTS), `/patient/reports` (`PatientReportsClient` + V2 private upload/grant/revoke), `/patient/prescriptions` (`PatientPrescriptionsClient` + daily dose adherence + `/api/prescription-scan`), `/patient/appointments` (`PatientAppointmentsClient` + Realtime Live Waiting Room tracker), `/patient/account` (`PatientAccountClient` + `/api/account` & `/api/family`).
5. Restore & wire Admin (`/admin/**` -> all 6 `Admin*Client` screens with real Recharts data) & Research (`/research/**` -> restore `origin/main` `ResearchDashboardClient` layout/charts wired to real `/api/research` cohorts & CSV, replacing `"HIPAA Compliant"` with `"De-Identified Synthetic Cohort"`).
6. Update `src/components/shared/AppSidebar.tsx` links and add collapsible **Quick Synthetic Demo Sign-In** buttons to `src/app/login/page.tsx`.
7. Update `docs/project/06_FEATURE_TRACEABILITY_AND_PROGRESS.md`.

Verify: Run `npm run typecheck` and `npm run build`. Confirm zero `MOCK_` constants remain in active role components.
```

---

## Milestone 4 — Distinctive Product Differentiators

### Specification
- **Objective:** Deliver the 4 flagship engineering differentiators: Patient Digital Twin (`FlashbackCard` + `FamilyHealthGraph` + Recharts), Global `Cmd+K` Clinical Command Palette (+ Jan Aushadhi → Billing), QR-Verified Prescriptions (`/verify/[hash]`), and Hybrid RAG + Split-Pane PDF Page Jump (`PatientChatClient`).
- **Dependencies:** M1, M2, M3.
- **Relevant Existing Files:** `src/components/doctor/{FlashbackCard,FamilyHealthGraph,DrugCostPanel,LiveBillingPanel}.tsx`, `src/components/patient/PatientChatClient.tsx`, `src/components/shared/DashboardShell.tsx`, `src/lib/audit-chain.ts`, `src/lib/clinical/approved-report.ts`, `src/lib/jan-aushadhi.ts`.
- **New Files Expected:** `src/components/shared/PatientDigitalTwin.tsx`, `src/components/shared/ClinicalCommandPalette.tsx`, `src/components/patient/DocumentJumpPreview.tsx`, `src/app/api/verify/[hash]/route.ts`, `src/app/verify/[hash]/page.tsx`.
- **Dependencies Added:** `npm install qrcode @types/qrcode`.
- **Implementation Order:** (1) `PatientDigitalTwin.tsx` embedded in Doctor & Patient views; (2) `ClinicalCommandPalette.tsx` mounted in `DashboardShell`; (3) QR generation in `approved-report.ts` + `/api/verify/[hash]` + `/verify/[hash]`; (4) Hybrid RAG `PatientChatClient.tsx` + `DocumentJumpPreview.tsx` `pdfjs-dist` split-pane; (5) `typecheck` + `build`.
- **Acceptance Criteria:** All 4 features operate end-to-end against Supabase queries; `typecheck` + `build` pass.
- **Verification Commands:** `npm run typecheck`, `npm run build`, static verification of `/verify/[hash]` & `/api/patient-bot`.
- **Forbidden:** Adding excluded Section 1/4 tech (WASM VAD, client PII NER, OTel waterfall, Eval workbench, Playwright suites), updating `emr_versions` post-insert, or exposing full PHI on `/verify/[hash]`.
- **Recommended Reasoning Level:** `High / Frontier`.

### Ready-to-Paste `/goal` Prompt (M4)
```text
/goal Execute Milestone 4 (M4 — Digital Twin, Cmd+K Palette, QR-Verified Rx & Hybrid RAG PDF Jump) in `C:\Users\shubh\Documents\ChatGPT\CliniQ+_v2` on branch `codex/v2-containment`.

Read FIRST:
- AGENTS.md
- docs/project/04_LLD_FRONTEND_UX_AND_COMPONENTS.md (Section 3)
- docs/project/06_FEATURE_TRACEABILITY_AND_PROGRESS.md
- src/components/doctor/{FlashbackCard,FamilyHealthGraph,DrugCostPanel,LiveBillingPanel}.tsx
- src/components/patient/PatientChatClient.tsx
- src/lib/audit-chain.ts
- src/lib/clinical/approved-report.ts
- src/components/shared/DashboardShell.tsx

Critical Rules:
1. Remember `emr_versions` is immutable post-insert; `verification_hash` is set by `trg_emr_version_prepare_seal` on `INSERT`. Read it directly from the inserted row.
2. Public `/verify/[hash]` must NEVER leak full private patient history—display only authenticity, clinician name, clinic, timestamp, and medication count.
3. Do NOT add excluded tech (no AudioWorklet/VAD WASM, no client PII NER/WebGPU, no OTel waterfall, no AI Eval workbench, no Playwright bloat).
4. Token optimization: Verify with `npm run typecheck` and `npm run build`.

Implement in Order:
1. Build `src/components/shared/PatientDigitalTwin.tsx` fusing `FlashbackCard` + `FamilyHealthGraph` + Recharts `LineChart` (`bp_systolic`, `bp_diastolic`, `hba1c`, `glucose`, `spo2`) across approved `emr_versions`, with range filters (`3M`/`6M`/`1Y`/`All`) and click-to-open visit summary. Embed in `PatientsClient` drawer, `DoctorDashboardClient`, and `PatientDashboardClient`.
2. Build `src/components/shared/ClinicalCommandPalette.tsx` (`Cmd+K`/`Ctrl+K`) mounted in `DashboardShell` for `doctor` & `admin`: search authorized patients, quick routes, live ICD-10-CM (`/api/icd/search` 300ms debounce), and Jan Aushadhi generics (`DRUG_DATABASE`). When inside an active consultation, attach selected ICD-10s to the draft and push Jan Aushadhi generic swaps into `DrugCostPanel` + `LiveBillingPanel`.
3. Install `qrcode @types/qrcode`. Update `src/lib/clinical/approved-report.ts` to embed a QR DataURL (`${APP_ORIGIN}/verify/${verification_hash}`) and SHA-256 seal in A4 print HTML. Build `GET /api/verify/[hash]` and `src/app/verify/[hash]/page.tsx`.
4. Wire `/patient/chat` (`PatientChatClient.tsx`) to `POST /api/patient-bot` (`match_patient_knowledge` Hybrid RAG) and build `src/components/patient/DocumentJumpPreview.tsx`: clicking `[SRC-N]` citation chips opens a 45% right split-pane loading `/api/documents/${sourceId}/content`, rendering exact `page` via `pdfjs-dist` `<canvas>` with highlighted excerpt (or approved visit card for `approved_visit`).
5. Update `docs/project/06_FEATURE_TRACEABILITY_AND_PROGRESS.md`.

Verify: Run `npm run typecheck` and `npm run build`. Report exact changed files and build output.
```

---

## Milestone 5 — Final Integration, Theme/Responsive Polish & Documentation

### Specification
- **Objective:** Final polish across themes and mobile/tablet breakpoints, verify `.env.example` & seed script, update `README.md` to 2027 SDE interview-ready quality, and perform final lint/typecheck/build + walkthrough checklist.
- **Dependencies:** M1–M4.
- **Relevant Existing Files:** `src/app/globals.css`, `src/components/shared/AppSidebar.tsx`, `.env.example`, `README.md`, `scripts/seed-rich-demo.mjs`, `docs/project/06_FEATURE_TRACEABILITY_AND_PROGRESS.md`.
- **Verification Commands:** `npm run lint`, `npm run typecheck`, `npm run build`.
- **Forbidden:** Removing features/UI depth, merging to `main`, pushing, or deploying to production.
- **Recommended Reasoning Level:** `Light / Fast`.

### Ready-to-Paste `/goal` Prompt (M5)
```text
/goal Execute Milestone 5 (M5 — Final Integration, Theme/Responsive QA & Interview-Grade Documentation) in `C:\Users\shubh\Documents\ChatGPT\CliniQ+_v2` on branch `codex/v2-containment`.

Read FIRST:
- AGENTS.md
- docs/project/00_MASTER_PROJECT_PLAN.md
- docs/project/06_FEATURE_TRACEABILITY_AND_PROGRESS.md
- README.md
- .env.example

Rules:
- Do NOT simplify any UI or remove features. Fix only contrast/theme regressions, responsive overflow, env/seed documentation, and README accuracy.
- Do NOT merge to `main`, push, or deploy.

Tasks:
1. Audit Dark and Light themes (`.role-shell`) and responsive layouts (`<1024px` `AppSidebar` collapse, stacked `ActiveConsultationClient`, responsive `PatientChatClient` split-pane) across all restored & upgraded routes. Fix any contrast or overflow issues cleanly.
2. Verify `.env.example` documents every active variable cleanly (`APP_ORIGIN`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DEEPGRAM_API_KEY`, `DEEPGRAM_PROJECT_ID`, `GROQ_API_KEY`, `AI_SPEECH_MODEL`, `AI_SPEECH_LANGUAGE`, `OCR_VISION_MODEL`, `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED`) with zero secrets. Verify `scripts/seed-rich-demo.mjs` syntax (`node --check scripts/seed-rich-demo.mjs`).
3. Update `README.md` with an engineering-grade overview covering: problem solved, CliniQ+ UI + MediFlow STT/EMR + V2 PostgreSQL architecture, data flow & concurrency/immutability design, 3-Agent SSE & Hybrid RAG mechanics, trade-offs, local setup + `npm run seed:demo`, demo roles, and honest clinical/verification boundaries.
4. Update `docs/project/06_FEATURE_TRACEABILITY_AND_PROGRESS.md` with exact verified vs credential-gated evidence.
5. Run `npm run lint`, `npm run typecheck`, and `npm run build` and report exact results.
```
