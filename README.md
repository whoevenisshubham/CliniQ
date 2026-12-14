# CLINIQ+ — Ambient Clinical Scribe, EMR & Continuity Platform

**CLINIQ+** is an end-to-end clinical documentation, OPD queue orchestration, and patient continuity platform built on **Next.js 16 (App Router)**, **React 19**, **TypeScript**, and **Supabase (PostgreSQL + `pgvector` + Auth + Storage + Realtime Broadcast)**.

It unifies **CliniQ+'s** multi-role clinical UX (Doctor, Patient, Receptionist, Admin, Research) with an incremental **Deepgram Nova-3** + **Groq (`llama-3.3-70b-versatile` & `llama-4-scout`)** AI pipeline, clinician-locked EMR provenance, tamper-evident **SHA-256** prescription sealing, and **Hybrid RAG** document citations.

---

## Core Architecture & Data Flow

```text
Browser (React 19 + Zustand + Dual-Mode STT)
   │
   ├── 1. Auth & Principal Resolution: httpOnly cookies -> auth.uid() -> public.users.auth_user_id (resolvePrincipal)
   ├── 2. Dual-Mode STT: WS /api/clinical/[id]/speech/live -> 2s fallback POST /api/stt/token (60s scoped key) -> 2.5s MediaRecorder /api/transcribe
   ├── 3. 3-Agent SSE Pipeline (POST /api/consultations/[id]/agents/stream):
   │      Scribe (delta ops + clinician lock guard) -> Safety Guard (cross-allergy + 15 DDI + dosage) -> Vernacular Translator (EN/HI/Hinglish + TTS)
   ├── 4. Atomic Seal (POST /api/clinical/[id]/approve):
   │      validate_clinical_snapshot (8-key invariant) -> INSERT emr_versions (BEFORE INSERT trigger trg_emr_version_prepare_seal) -> prescriptions + audit_log hash chain
   ├── 5. Zero-PHI Realtime Sync: Server-published Supabase Broadcast (clinic-queue:{workspaceId}) + /api/queue/stream SSE fallback
   └── 6. Hybrid RAG (POST /api/patient-bot): match_patient_knowledge (pgvector + tsvector + pg_trgm) -> [SRC-N] citations -> pdfjs-dist canvas jump
```

### Key Architectural Trade-Offs
- **PostgreSQL Modular Monolith over Multi-DB:** All clinical drafts, immutable `emr_versions`, `pgvector` chunks, and hash-chained `audit_log` live in Supabase PostgreSQL with Row-Level Security, avoiding cross-database distributed transactions.
- **`BEFORE INSERT` Sealing vs Post-Insert `UPDATE`:** `emr_versions` enforces `approved_immutable` (`BEFORE UPDATE OR DELETE`). `trg_emr_version_prepare_seal` seals `verification_hash`, `audit_chain_prev`, and metadata atomically during `INSERT`.
- **Non-PHI Realtime Broadcast + SSE Fallback:** Because `httpOnly` auth cookies prevent browser `postgres_changes` subscriptions, the server publishes PHI-free `clinic_event` notifications over Supabase Broadcast with automatic `/api/queue/stream` SSE fallback, triggering scoped API re-fetches.
- **Clinician Lock Provenance:** Manual clinician edits set `field_provenance[field].lockedByClinician = true`; subsequent AI delta merges skip locked fields and record skipped suggestions in `revision_diff_log`.

---

## Role Consoles & Differentiators

- **Doctor (`/doctor`, `/consultations`, `/doctor/patients`, `/doctor/emr`, `/doctor/alerts`, `/doctor/billing`):** Live 3-column consultation cockpit, 3-Agent SSE strip, `ClinicalRadar` gap pills, Git-style `RevisionDiffDrawer`, `ICD10Search` (local Indian OPD + NIH Clinical Tables), `PatientDigitalTwin` (Recharts vitals + `FlashbackCard` + `FamilyHealthGraph`), and `Cmd+K` `ClinicalCommandPalette` synced with Jan Aushadhi pricing & `LiveBillingPanel`.
- **Patient (`/patient`, `/patient/reports`, `/patient/prescriptions`, `/patient/appointments`, `/patient/chat`, `/patient/account`):** Medication adherence & `PatientDigitalTwin`, private document upload/sharing (`/records`), Vision OCR prescription scan, live waiting room tracker, and Hybrid RAG chat with `DocumentJumpPreview` (`pdfjs-dist` page jump).
- **Receptionist (`/receptionist`), Admin (`/admin/**`), Research (`/research/**`):** Live queue intake & vitals, 6-screen admin analytics/audit console, and 4-view de-identified cohort explorer.
- **Public Verification (`/verify/[hash]`):** Zero-PHI QR-code prescription seal verification.

---

## Local Setup & Verification

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment:**
   Copy `.env.example` to `.env.local` and supply your Supabase, Deepgram, and Groq keys.
3. **Apply migrations & seed synthetic demo data:**
   ```bash
   npm run seed:demo
   ```
   Synthetic demo accounts (password `DemoCliniq!2026`, also available via the collapsible **Quick Synthetic Demo Sign-In** on `/login`):
   - Doctor: `dr.arjun@cliniq.demo`
   - Receptionist: `reception@cliniq.demo`
   - Patient: `priya.sharma@cliniq.demo`
   - Admin: `admin@cliniq.demo`
   - Researcher: `research@cliniq.demo`
4. **Run static & build checks:**
   ```bash
   npm run lint
   npm run typecheck
   npm run build
   ```

---

## Verification Boundary
- **Verified locally without `.env.local`:** `npm run lint`, `npm run typecheck`, `npm run build` (`51/51` pages), `node --check scripts/seed-rich-demo.mjs`, and zero `MOCK_*` / stub route scans.
- **Credential-gated (requires `.env.local`):** Live Supabase DB migrations/seeding, Deepgram Nova-3 WS streaming, Groq LLM/OCR inference, and live Realtime Broadcast delivery.
