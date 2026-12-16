# 00 — CLINIQ+ V2 Master Project Plan

**Document Status:** M0 Architecture Lock (Verified against repo HEAD `7818207`)
**Canonical Repository:** `https://github.com/whoevenisshubham/CliniQ`
**Active Working Branch:** `codex/v2-containment` (`781820766b3eb3c25925ad704a7124c0d737c523`)
**Original UI Baseline:** `origin/main` (`d2fadb62a87137ff0f7920803cc06563dcce282a`)
**Reference Repository:** `https://github.com/sujitjaju1/mediflow` (`code_till_11th_April` `45fbfb8`, `code_till_12th_April` `047d466`)

---

## 1. Product Vision & Strategic Mandate

CLINIQ+ V2 is a **full-stack clinical intelligence, live ambient documentation, and patient continuity platform** engineered for 2027 SDE/SWE and AI Systems Engineer standards.

The core product mandate combines three distinct engineering strengths into **one coherent Next.js + Supabase modular monolith**:
1. **CliniQ+ (`origin/main`) Frontend Breadth & Design Language**: Restore, reconnect, and elevate the complete multi-role product experience across Doctor, Patient, Receptionist, Admin, and Research—dense clinical surfaces, dark navy & crisp light themes, Recharts visualizations, interactive graphs, drawers, modals, and contextual consultation panels. **Simpler pages or generic CRUD tables are explicitly rejected.**
2. **MediFlow (`047d466` / `45fbfb8`) Working STT & Incremental EMR Core**: Port MediFlow's practical Deepgram Nova-3 live streaming lifecycle, finalized-segment cursor, single-flight coalesced delta extraction (`llama-3.3-70b-versatile`), fragmented prescription assembly, class-level cross-allergy warnings, NIH Clinical Tables ICD-10-CM search, and Hindi/Hinglish follow-up inference.
3. **CliniQ V2 (`codex/v2-containment`) Database, Auth & Document Spine**: Preserve Supabase Auth (`auth_user_id` → `public.users`), PostgreSQL relational data model, RLS, private Storage + `pdfjs-dist` chunking, immutable `emr_versions`, `audit_log` hash chain, and A4 selected-version print—while removing accidental complexity (23 `containLegacyRoute` 503 stubs, 1-shot allowance/flag lockouts, brittle verbatim AI rejections, and stripped `RoleHome` UI stubs).

---

## 2. Verified Baseline Snapshot (M0 Audit)

| Item | Verified Fact (Observed Directly) |
|---|---|
| **Git Branch & HEAD** | `codex/v2-containment` at `7818207` (`origin/codex/v2-containment`); `origin/main` at `d2fadb6` |
| **Working Tree** | Untracked `docs/architecture/` (7 Archify HTML diagrams + `README.md` pinned to `7818207`) — preserved untouched |
| **Root `AGENTS.md`** | Absent prior to M0; created concisely at repo root |
| **Env Configuration** | `.env.local` absent locally; `.env.example` sets all live flags (`AI_ENABLED`, `SPEECH_ENABLED`, `OCR_ENABLED`, `GOOGLE_AUTH_ENABLED`) to `false` |
| **Manifest Stack** | `next: 16.1.6`, `react: 19.2.3`, `typescript: ^5`, `tailwindcss: ^4`, `@supabase/ssr: ^0.8.0`, `@supabase/supabase-js: ^2.97.0`, `@deepgram/sdk: ^4.11.3`, `groq-sdk: ^0.37.0`, `pdfjs-dist: 6.4.299`, `@napi-rs/canvas: 1.0.13`, `recharts: ^3.7.0`, `framer-motion: ^12.34.3`, `zustand: ^5.0.11`, `ws: 8.18.3`, `@vercel/functions: 3.10.0` |
| **Baseline Typecheck** | `npm run typecheck` (`tsc --noEmit --incremental false`) → **PASS (exit 0)** |
| **Baseline Build** | `npm run build` (`prebuild` + `next build --webpack`) → **PASS (exit 0, 46/46 pages)** |
| **Legacy Containment** | **23 API routes** wrapped in `containLegacyRoute()` (`src/lib/server/containment.ts`) returning `503 WORKFLOW_NOT_READY` |
| **Bypassed UI Screens** | **17+ original CliniQ+ client screens** (`DoctorDashboardClient`, `PatientsClient`, `EMRRecordsClient`, `BillingClient`, `Patient*Client` × 6, `ReceptionistDashboardClient`, `Admin*Client` × 6, `ActiveConsultationClient`) currently have `0` active page entry-point references; `SafetyAlertsClient` & `ResearchDashboardClient` were stripped down in `codex/v2-containment` |
| **Migrations** | 31 SQL files (`001_nexusmd_schema.sql`..`202610290005_extended_streaming.sql`) intact |

---

## 3. Target Product Scope & Explicit Exclusions

### 3.1 In-Scope Product Areas (Features A–H)
- **A — Full CliniQ+ Frontend Restoration:** Doctor, Receptionist, Patient, Admin, and Research full screens backed by real Supabase queries and deterministic synthetic seed data (zero `MOCK_*` arrays, zero `RoleHome` stubs).
- **B — Flagship Live Consultation Engine:** Dual-mode Deepgram streaming (Vercel WS + local `next dev` token/chunk fallback), MediFlow delta extraction + fragmented Rx merging + clinician-locked field protection, 3-stage SSE pipeline (`Scribe` → `Safety/Dosage Guard` → `Vernacular Care Translator` + Web Speech TTS), auto-dismissing `ClinicalRadar`, bidirectional Transcript ↔ EMR cross-highlighting, Git-style diffs + revision drawer, and all right-side panels (`SafetyAlertSidebar`, `DrugCostPanel`, `LiveBillingPanel`, `PatientSummaryPanel`, `ConsentRecorder`, `AuditTrailPanel`, `RuralModeIndicator`, `ICD10Search`).
- **C — Realtime Clinic Command Center:** Server-published Supabase Realtime Broadcast synchronizing Receptionist intake/triage → Doctor `Today's Queue` → Patient Live Waiting Room (with zero PHI in broadcast payloads).
- **D — Patient Digital Twin:** Longitudinal timeline fusing `FlashbackCard`, `FamilyHealthGraph`, Recharts vitals/labs plots, medication start/stop bands, and linked records.
- **E — `Cmd+K` Clinical Command Palette:** Global shortcut for patients, consultations, ICD-10-CM codes (NIH Clinical Tables API), and Jan Aushadhi generic-vs-brand optimization connected to `DrugCostPanel` and `LiveBillingPanel`.
- **F — QR-Verified Prescriptions:** SHA-256 tamper-evident hash chain (`audit-chain.ts` + `BEFORE INSERT` DB seal trigger) embedded as a scannable QR code on A4 printouts (`approved-report.ts`), backed by minimal non-PHI `/verify/[hash]`.
- **G — Hybrid RAG + Document Evidence:** `pgvector` + PostgreSQL FTS (`tsvector` + `pg_trgm`) over uploaded documents and approved `emr_versions`, powering `PatientChatClient` with `[SRC-N]` citation chips and Split-Pane `pdfjs-dist` PDF page jump (graceful lexical fallback when no embedding provider is configured).
- **H — Patient Document & OCR Workflows:** Preserved V2 private upload, `pdfjs-dist` parsing, provider grants/revocation, and reviewable Vision OCR (`meta-llama/llama-4-scout-17b-16e-instruct` / configured model) — never auto-approving OCR text.

### 3.2 Explicit Exclusions (Locked)
- **No** `AudioWorklet` / Silero VAD WASM pipeline.
- **No** client-side PII NER / WebGPU redaction project.
- **No** dedicated OpenTelemetry latency waterfall subsystem.
- **No** dedicated AI evaluation workbench.
- **No** massive additional test frameworks or running 500-test Vitest suites on routine milestones.
- **No** MongoDB, Redis, Kafka, Kubernetes, or separate microservices.

---

## 4. Technology Decisions & Rationale

| Layer | Chosen Tech | Why (Engineering Rationale) |
|---|---|---|
| **App Framework** | Next.js `16.1.6` App Router + React `19.2.3` + TypeScript strict | Single deployable modular monolith; SSR + Route Handlers + WS/SSE in one codebase; zero migration churn. |
| **UI & Charts** | Tailwind v4 + Radix UI + Framer Motion + Recharts + Lucide | Already installed; delivers high-density clinical UI, accessible modals/dialogs, and responsive time-series charts without extra libs. |
| **State** | React state + `useConsultationStore` (Zustand) + `localStorage` opt-in rural recovery | Preserves focus/caret during saves; avoids adding Redux/React Query boilerplate. |
| **Validation** | `zod` (or strict typed validators at API boundaries; add `zod` cleanly in M1 if not installed) | Single runtime schema boundary for HTTP inputs and LLM JSON responses. *(Note: `zod` is not yet in `package.json`; install `zod` + `qrcode` + `@types/qrcode` in M1/M4 only as specified.)* |
| **Database & Search** | Supabase PostgreSQL + `pgvector` + `pg_trgm` + `tsvector` + RLS | Eliminates MongoDB & external vector DBs; hybrid lexical + semantic RAG runs natively in Postgres. |
| **Realtime** | Supabase Realtime Broadcast (server-published) + `/api/queue/stream` SSE fallback | Solves `httpOnly` auth cookie + revoked `anon` table `SELECT` constraints cleanly without exposing PHI on public channels. |
| **Speech & AI** | Deepgram `nova-3-medical` (`multi`/`hi`) + Groq `llama-3.3-70b-versatile` + Groq Vision (`meta-llama/llama-4-scout-17b-16e-instruct`) | Fast, free-tier friendly, proven across CliniQ/MediFlow Hindi/Hinglish clinical audio and JSON extraction. |
| **Coding & Print** | NIH Clinical Tables ICD-10-CM API + `qrcode` + `approved-report.ts` + Web Speech API TTS | Zero-cost authoritative ICD-10 lookup, native browser vernacular TTS, and offline-verifiable QR seals. |

---

## 5. Critical Invariants & Risks Identified in M0

1. **`approved_immutable` Trigger on `emr_versions`**: Updating `emr_versions` after `INSERT` raises `APPROVED_IMMUTABLE`. **Resolution:** Compute `verification_hash`, `audit_chain_prev`, and propagate `icd_codes`/`vernacular_summary`/`follow_up_due_at` in a `BEFORE INSERT` trigger (`private.prepare_emr_version_seal`).
2. **8-Key `clinical_drafts.snapshot` Guard**: `private.validate_clinical_snapshot` rejects extra keys inside `snapshot`. **Resolution:** Store `icd_codes`, `field_provenance`, `gap_prompts`, `revision_diff_log`, `vernacular_summary`, `follow_up_due_at` in dedicated columns.
3. **Local vs Vercel WebSocket Upgrades**: `@vercel/functions`'s `upgradeWebSocket` works on Vercel Node functions, whereas local `next dev` can fail App Router WS upgrades. **Resolution:** Dual-mode `useScribeStream` (WS relay → `/api/stt/token` 60s Deepgram key → chunked `/api/transcribe`).
4. **UUID vs Legacy String IDs**: `origin/main` `ReceptionistDashboardClient` hardcoded `'demo-doctor-001'` and `api/patients` generated `'patient-' + Date.now()`. V2 columns are `uuid`. **Resolution:** Always query real doctor UUIDs (`GET /api/queue?include=doctors`) and insert walk-ins with `user_id = NULL` (`uuid` PK).
5. **Local `.env.local` & Live Keys**: Currently `.env.local` is absent locally, so live Deepgram/Groq calls require populating `.env.local` before live runtime testing. Code and builds (`typecheck` + `build`) must work cleanly with or without keys, degrading gracefully at runtime.

---

## 6. Five-Milestone Execution Sequence

- **M0 (Current — Complete):** Deep audit, HLD/LLD docs (`docs/project/00..06`), `AGENTS.md`, baseline `typecheck` + `build` verification. Zero source edits.
- **M1:** Backend foundation, de-bloat lockouts, unblock 23 APIs, additive migrations (`202612140001`, `202612140002`) & rich synthetic seed.
- **M2:** Flagship dual-mode live STT, MediFlow delta EMR + safety + ICD-10, 3-Agent SSE pipeline, Clinical Radar, cross-highlighting, Git diffs, Vernacular TTS inside rich `ActiveConsultationClient`.
- **M3:** Restore & data-wire ALL bypassed CliniQ+ screens across Doctor, Receptionist, Patient, Admin, and Research + Realtime Broadcast queue sync.
- **M4:** Build Patient Digital Twin timeline, `Cmd+K` Command Palette + Jan Aushadhi billing sync, QR-verified Rx + `/verify/[hash]`, and Hybrid RAG + split-pane PDF page jump.
- **M5:** Dark/light theme & responsive QA, seed/env check, comprehensive engineering `README.md`, and targeted E2E smoke walkthrough.

---

## 7. Definition of Done

1. Every role (`/doctor`, `/patient`, `/receptionist`, `/admin`, `/research`) renders rich, restored, data-backed CliniQ+ screens with zero `MOCK_*` arrays and zero `RoleHome`/503 stubs.
2. Live consultation supports dual-mode Deepgram streaming, coalesced incremental delta EMR, fragmented Rx merging, clinician edit locks, 3-Agent SSE progress, Clinical Radar, cross-highlighting, Git revision diffs, ICD-10 search, Jan Aushadhi cost analysis, live billing, and Vernacular TTS.
3. Receptionist triage, Doctor queue, and Patient waiting room synchronize in real time via non-PHI Realtime Broadcast.
4. Patient Digital Twin timeline, `Cmd+K` palette, QR-verified A4 Rx + `/verify/[hash]`, and Hybrid RAG + split-pane PDF page jump function end-to-end.
5. `npm run typecheck`, `npm run build`, and `npm run lint` (0 errors) pass cleanly; `README.md` accurately documents architecture, setup, demo roles, verified vs credential-gated behaviors, and trade-offs.
