# 04 — CLINIQ+ V2 Low-Level Design: Frontend UX, Component Parity & Upgrades

**Parent Plan:** [00_MASTER_PROJECT_PLAN.md](00_MASTER_PROJECT_PLAN.md)
**Visual Foundation:** CliniQ `origin/main` (`d2fadb6`) + `.role-shell` dark/light CSS tokens (`src/app/globals.css`).

---

## 1. Original CliniQ Component Restoration Matrix (Complete Inventory)

| Component | Current Status in `7818207` | Action Classification | Target Route & Data Wiring |
|---|---|---|---|
| `DoctorDashboardClient.tsx` | Unused (`0` refs; bypassed by `RoleHome`) | `RESTORE-CLINIQ` + `UPGRADE-UI` | `/doctor` → `/api/doctor/overview`, `/api/queue`, `useClinicRealtime` |
| `ActiveConsultationClient.tsx` | Unused (`0` page refs; bypassed by `ConsultationReview`) | `RESTORE-CLINIQ` + `UPGRADE-UI` | `/consultations`, `/doctor/consultation` → `useScribeStream`, SSE 3-Agent pipeline |
| `LiveTranscriptPanel.tsx` | Active inside `LiveSpeechCapture` | `KEEP-V2` + `UPGRADE-UI` | Add speaker badges & click-to-highlight EMR cross-linking |
| `PatientsClient.tsx` | Unused (`0` refs; bypassed by `RoleHome`) | `RESTORE-CLINIQ` + `UPGRADE-UI` | `/doctor/patients` → `/api/patients` + embedded `PatientDigitalTwin` drawer |
| `EMRRecordsClient.tsx` | Unused (`0` refs; redirected to `?view=history`) | `RESTORE-CLINIQ` + `UPGRADE-UI` | `/doctor/emr` → `/api/consultations`, `emr_versions`, diff drawer, QR print |
| `BillingClient.tsx` | Unused (`0` refs; replaced by `BillingWorkspace`) | `RESTORE-CLINIQ` | `/doctor/billing`, `/billing` → `/api/billing`, `/api/consultations/[id]/billing` |
| `SafetyAlertsClient.tsx` | Stripped in V2 (`619` lines removed) | `RESTORE-CLINIQ` (`origin/main`) | `/doctor/alerts` → `/api/safety` + `safety-rules.ts` |
| `FlashbackCard.tsx` | Unused (`MOCK_FLASHBACKS`) | `RESTORE-CLINIQ` + `UPGRADE-UI` | Embedded in `DoctorDashboardClient` & fused into `PatientDigitalTwin` |
| `FamilyHealthGraph.tsx` | Unused on Doctor; SVG tree in `AccountWorkspace` | `RESTORE-CLINIQ` + `UPGRADE-UI` | Wired to `/api/family` inside `DoctorDashboardClient`, `PatientDigitalTwin`, `PatientAccountClient` |
| `TriagePanel.tsx` | Unused (`0` page refs) | `RESTORE-CLINIQ` | `DoctorDashboardClient` emergency triage patch → creates real emergency encounter |
| `DrugCostPanel.tsx` | Unused (`0` page refs) | `RESTORE-CLINIQ` + `UPGRADE-UI` | Right drawer in `ActiveConsultationClient` + `Cmd+K` generic swap |
| `LiveBillingPanel.tsx` | Unused (`0` page refs) | `RESTORE-CLINIQ` + `UPGRADE-UI` | Right drawer in `ActiveConsultationClient` synced with `DrugCostPanel` |
| `AuditTrailPanel.tsx` | Unused (`0` page refs) | `RESTORE-CLINIQ` | Right drawer in `ActiveConsultationClient` backed by `audit_log` |
| `ConsentRecorder.tsx` | Unused (`0` page refs) | `RESTORE-CLINIQ` | Toolbar modal in `ActiveConsultationClient` → `/api/consent` |
| `PatientSummaryPanel.tsx` | Unused (`0` page refs) | `RESTORE-CLINIQ` + `UPGRADE-UI` | Right drawer in `ActiveConsultationClient` + Vernacular Translator + Web Speech TTS |
| `PatientDashboardClient.tsx` | Unused (`0` refs; bypassed by `RoleHome`) | `RESTORE-CLINIQ` + `UPGRADE-UI` | `/patient` → real adherence/visits + `PatientDigitalTwin` (remove fake `78/100` score) |
| `PatientReportsClient.tsx` | Unused (`0` refs; redirected to `/records`) | `RESTORE-CLINIQ` + `KEEP-V2` | `/patient/reports` → merge rich UI with V2 private upload/grant/revoke (`DocumentWorkspace` APIs) |
| `PatientPrescriptionsClient.tsx` | Unused (`0` refs; redirected to `/continuity`) | `RESTORE-CLINIQ` + `UPGRADE-UI` | `/patient/prescriptions` → `/api/patients/[id]/prescriptions`, `/api/continuity`, `/api/prescription-scan` |
| `PatientAppointmentsClient.tsx` | Unused (`0` refs; redirected to `/care`) | `RESTORE-CLINIQ` + `UPGRADE-UI` | `/patient/appointments` → `/api/patients/[id]/appointments` + `useClinicRealtime` waiting room |
| `PatientAccountClient.tsx` | Unused (`0` refs; replaced by `AccountWorkspace`) | `RESTORE-CLINIQ` + `KEEP-V2` | `/patient/account` → merge CliniQ+ card UI with V2 `/api/account` & `/api/family` |
| `PatientChatClient.tsx` | Unused (`0` refs; redirected to `/evidence`) | `RESTORE-CLINIQ` + `UPGRADE-UI` | `/patient/chat` → Hybrid RAG `/api/patient-bot` + Split-Pane `DocumentJumpPreview` |
| `ReceptionistDashboardClient.tsx` | Unused (`0` refs; `/receptionist` redirects to `/care`) | `RESTORE-CLINIQ` + `UPGRADE-UI` | `/receptionist` → real doctors, `/api/queue`, `/api/patients`, `useClinicRealtime` |
| `AdminDashboardClient`..`SettingsClient` (6) | Unused (`0` refs; replaced by `WorkspaceAdministration`) | `RESTORE-CLINIQ` | `/admin/**` → `/api/admin/*` + `/api/workspace-admin` (real Recharts charts) |
| `ResearchDashboardClient.tsx` | Stripped in V2 (`148` lines removed) | `RESTORE-CLINIQ` (`origin/main`) | `/research/**` → `/api/research` real de-identified cohort aggregates + CSV |
| `ProtocolCreditBadge.tsx` | Unused | `RESTORE-CLINIQ` | Optional clinic protocol badge in `DoctorDashboardClient` (clearly synthetic) |
| `VisionAnonymizer.tsx` | Unused | `KEEP-REFERENCE` | Retained in `src/components/shared/`; NOT expanded into excluded NER/WebGPU scope |
| `RuralModeIndicator.tsx` | Unused (`0` page refs) | `RESTORE-CLINIQ` | `ActiveConsultationClient` top bar + `useOfflineSync` IndexedDB/localStorage recovery |
| `RoleHome.tsx`, `WorkspaceAdministration.tsx` | Active V2 stubs | `RETIRE-STUB` | Replaced at primary routes by restored CliniQ+ screens |

---

## 2. Route & Navigation Map (`AppSidebar.tsx`)

- **Doctor:** `/doctor` (Dashboard), `/doctor/patients` (Patients), `/consultations` (Active Consult), `/doctor/emr` (EMR Records), `/doctor/alerts` (Safety Alerts), `/doctor/billing` (Billing), `/records` (Shared Documents), `/care` (Clinic Queue & Appointments).
- **Patient:** `/patient` (My Health), `/patient/reports` (My Reports), `/patient/prescriptions` (Prescriptions & Scan), `/patient/appointments` (Appointments & Live Queue), `/patient/chat` (AI Health Assistant), `/patient/account` (My Account & Family).
- **Receptionist:** `/receptionist` (Front Desk — direct render, NO redirect).
- **Admin:** `/admin` (Overview), `/admin/consultations`, `/admin/users`, `/admin/audit`, `/admin/analytics`, `/admin/settings`.
- **Research:** `/research` (Insights), `/research/epidemiology`, `/research/cases`, `/research/analytics`.
- **Public / Auth:** `/` (Landing), `/login` (Email/Password + Google OAuth + Collapsible Synthetic Demo Sign-In), `/verify/[hash]` (**NEW** QR Prescription Verification).

---

## 3. Detailed UI & State Specifications for Flagship & Creative Features

### 3.1 Flagship Consultation Cockpit (`ActiveConsultationClient.tsx`)
- **Layout:** Responsive 3-zone grid (`lg:grid-cols-[340px_1fr_360px]` on desktop, tabbed/stacked cleanly on `<1024px`).
- **State Spine:**
  * Initial hydration from `GET /api/clinical/[id]` (`visit`, `draft`, `segments`, `patient`, `approved`, `prescriptions`, `documents`).
  * Local edit lock map: editing any EMR input sets `field_provenance[field].lockedByClinician = true` in component state + persists on save (`PATCH /api/consultations/[id]/emr`). Unlocking requires an explicit `"Unlock AI updates"` button click.
  * `useScribeStream(cid)` buffers finalized speech segments (`1200ms` coalescing, 1 in-flight SSE request) → calls `POST /api/consultations/[id]/agents/stream` → reads `agent_status`, `scribe_delta`, `safety_result`, `translator_result`.
- **New Sub-Components:**
  1. `AgentPipelineStrip.tsx`: 3 horizontal pills (`1. Scribe` · `2. Safety & Dosage` · `3. Vernacular Plan`) showing live `idle` / `running` spinner / `done` badge + counts.
  2. `ClinicalRadar.tsx`: Collapsible amber/sky pill strip above the EMR listing active `gap_prompts` (`"Duration of dizziness missing"`, `"Check Penicillin allergy"`). Clicking focuses the target EMR field; `scribe_delta.resolved_gap_ids` smoothly animates them away.
  3. **Bidirectional Cross-Highlighting:**
     * Clicking an EMR field/pill sets `highlightedSegments = field_provenance[path].segmentIds` and scrolls the first matching segment card inside `LiveTranscriptPanel`'s inner `<ScrollArea>` viewport (never scrolling the outer page).
     * Clicking any segment card in `LiveTranscriptPanel` highlights all EMR sections whose `field_provenance` contains `segment.id`.
  4. **Git-Style Inline Diffs & Time-Travel Drawer:**
     * Each field header shows `+ AI Added`, `~ AI Updated`, or `🔒 Locked` badge when changed in the latest delta.
     * `"Revision History"` button opens a Radix `Dialog`/slide-over rendering `clinical_drafts.revision_diff_log` chronologically with green `+` / red `-` diffs.
  5. **Vernacular Summary & Web Speech TTS (`PatientSummaryPanel.tsx`):**
     * Language selector (`English` / `Hindi` / `Hinglish`), `"Generate Plan"` trigger (`mode: 'translate_only'`), structured meal-time medication table, warning signs, and `"Read Aloud"` button (`window.speechSynthesis`, `hi-IN` / `en-IN`, Play/Pause/Stop).

### 3.2 `PatientDigitalTwin.tsx` (`FlashbackCard` + `FamilyHealthGraph` + Recharts)
- Shared across `PatientsClient` (drawer), `DoctorDashboardClient` (featured patient preview), and `PatientDashboardClient`.
- **3 Synchronized Views:**
  1. **Longitudinal Timeline:** Range pills (`3M`, `6M`, `1Y`, `All`) plotting approved `emr_versions`, medication start/stop events, and uploaded lab reports. Clicking any node expands its `FlashbackCard` summary + `/api/clinical/approved/[id]` link.
  2. **Vitals & Labs Chart:** Recharts `ResponsiveContainer` + `LineChart` plotting `bp_systolic`, `bp_diastolic`, `hba1c`, `glucose`, and `spo2` from approved `emr_versions`. Handles empty/single-point states gracefully without fake lines.
  3. **Hereditary Tree:** Interactive `FamilyHealthGraph` displaying `family_members` `parent_id` edges and shared chronic conditions.

### 3.3 `ClinicalCommandPalette.tsx` (`Cmd+K`)
- Mounted in `DashboardShell` for `doctor` and `admin`. Opens on `Cmd+K` / `Ctrl+K` or sidebar button.
- Live filter groups: **Patients**, **Quick Navigation**, **ICD-10-CM Codes** (300ms debounced `GET /api/icd/search`), **Jan Aushadhi Generics** (`DRUG_DATABASE`).
- When an active consultation is open (via `useConsultationStore` / URL `?id=`), selecting an ICD-10 inserts it into `clinical_drafts.icd_codes`; selecting a Jan Aushadhi generic swap updates `DrugCostPanel` and adds/updates an itemized estimate in `LiveBillingPanel`.

### 3.4 QR-Verified Prescriptions (`approved-report.ts` + `/verify/[hash]`)
- `approved-report.ts` embeds `qrcode.toDataURL(`${origin}/verify/${record.verification_hash}`)` in the A4 print footer with truncated SHA-256 hash.
- `src/app/verify/[hash]/page.tsx` fetches `GET /api/verify/[hash]` and renders an accessible dark/light verification badge (`Authentic Approved Prescription — SHA-256 Chain Intact` + Doctor, Clinic, Approved Date, Medication Count).

### 3.5 Hybrid RAG + Split-Pane PDF Page Jump (`PatientChatClient.tsx`)
- Assistant messages render inline `[SRC-N]` citation pills (`title · p.X`).
- Clicking a citation opens `DocumentJumpPreview.tsx` (45% right split-pane on desktop, full sheet on mobile):
  * For `document`: fetches `/api/documents/${sourceId}/content`, loads PDF via `pdfjs-dist`, renders exact `page` on `<canvas>` with zoom/page controls + highlighted `excerpt` banner.
  * For `approved_visit`: displays the approved visit snapshot & vernacular summary.

### 3.6 Theme, Accessibility & Responsive Rules
- Every restored & new component uses CSS variables (`bg-[var(--surface)]`, `text-[var(--foreground)]`, `border-[var(--border)]`)—no hardcoded white-only or black-only text that breaks theme switching.
- `AppSidebar` collapses automatically below `1024px` (`lg`); all tables wrap inside `overflow-x-auto`.
- Every data surface implements explicit **Loading** (skeleton/spinner), **Empty** (clear CTA), and **Error** (actionable retry) states.
