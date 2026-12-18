# 01 — CLINIQ+ V2 High-Level System Architecture (HLD)

**Parent Plan:** [00_MASTER_PROJECT_PLAN.md](00_MASTER_PROJECT_PLAN.md)
**Target Runtime:** Next.js 16.1.6 Modular Monolith (Vercel `bom1` / Local `next dev`) + Supabase Platform (Mumbai)

---

## 1. System Context & Topology

```mermaid
flowchart TB
  subgraph Client["Browser Client (React 19 + Tailwind v4 + Radix + Recharts + Zustand)"]
    Shell["DashboardShell + AppSidebar + ThemeProvider + Cmd+K Palette"]
    DocUI["Doctor Cockpit: Dashboard / Patients / ActiveConsultation / EMR / Alerts / Billing"]
    PatUI["Patient Portal: Dashboard + DigitalTwin / Reports / Rx + Scanner / Appointments / RAG Chat / Account"]
    OpsUI["Receptionist Front Desk / Admin (6 Screens) / Research (4 Views) / Public QR Verify"]
    Hooks["useScribeStream (Dual-Mode STT) + useClinicRealtime + Web Speech TTS"]
  end

  subgraph Monolith["Next.js 16 App Router Server (Modular Monolith)"]
    Proxy["src/proxy.ts (Session & Role Route Guard)"]
    Principal["resolvePrincipal(): auth.uid() -> auth_user_id -> public.users.id"]
    STT["WS Relay (/api/clinical/[id]/speech/live) + /api/stt/token + /api/transcribe"]
    SSE["3-Agent SSE Pipeline (/api/consultations/[id]/agents/stream)"]
    CoreAPI["Clinical / EMR / Safety / ICD-10 / Billing / Queue / Care / Admin / Research / Verify"]
    DocRAG["Documents / PDF Worker / Vision OCR / Hybrid RAG (/api/patient-bot)"]
    RTB["Realtime Broadcast Publisher (admin.channel)"]
  end

  subgraph Supabase["Supabase Platform"]
    Auth["Supabase Auth (Email/Password + Google OAuth PKCE)"]
    PG["PostgreSQL + pgvector + pg_trgm + RLS + Immutable Triggers"]
    Storage["Private Bucket: clinical-documents"]
    RT["Supabase Realtime Broadcast (clinic-queue:{workspaceId})"]
  end

  subgraph External["External APIs (Server-Only Credentials)"]
    DG["Deepgram Nova-3-Medical (Streaming & Batch STT)"]
    Groq["Groq API (llama-3.3-70b-versatile + llama-4-scout Vision)"]
    NIH["NIH Clinical Tables ICD-10-CM API (Public Free)"]
  end

  Client -->|"HTTPS / SSE / WS"| Monolith
  Hooks -->|"Subscribe clinic-queue:{workspaceId}"| RT
  STT -->|"WSS / REST"| DG
  SSE -->|"Delta EMR & Vernacular JSON"| Groq
  DocRAG -->|"Vision OCR & Grounded RAG"| Groq
  CoreAPI -->|"ICD-10 Search"| NIH
  Monolith -->|"Server / Admin Client"| PG
  Monolith -->|"Private Signed/Streamed Bytes"| Storage
  Monolith -->|"JWT / Session Verify"| Auth
  RTB -->|"Broadcast Non-PHI Trigger"| RT
```

---

## 2. Frontend / Backend Boundaries & Modular Layers

1. **Presentation Layer (`src/app/**`, `src/components/**`, `src/hooks/**`, `src/store/**`)**:
   - Server Components (`page.tsx`, `layout.tsx`) verify principal identity via `requirePrincipal()` (`src/lib/server/auth/context.ts`) and pass sanitized `user` context into Client Components.
   - Client Components communicate strictly with Next.js Route Handlers (`/api/*`) using `cache: "no-store"` and explicit loading/empty/error states—never embedding `SUPABASE_SERVICE_ROLE_KEY`, `DEEPGRAM_API_KEY`, or `GROQ_API_KEY`.
2. **Transport & API Boundary (`src/app/api/**`)**:
   - `src/proxy.ts` gates `/doctor/*`, `/patient/*`, `/admin/*`, `/research/*`, `/receptionist/*` at request edge; every `/api/*` route independently validates session (`resolvePrincipal()`), role, resource ownership, and Zod payload schema.
   - Standardized JSON error helper `errorResponse()` (`src/lib/server/http.ts`) maps domain errors (`401`, `403`, `404`, `409`, `422`, `429`, `503`).
3. **Domain & Service Layer (`src/lib/clinical/**`, `src/lib/server/**`)**:
   - Pure clinical rules (`delta-prompt.ts`, `merge.ts`, `normalizeMedications.ts`, `safety-rules.ts`, `follow-up.ts`, `jan-aushadhi.ts`, `billing-engine.ts`, `audit-chain.ts`, `approved-report.ts`) live in `src/lib/clinical/` & `src/lib/` so both server services and client previews/calculators stay consistent.
   - Server orchestrators (`src/lib/server/{clinical,documents,scheduling,continuity,billing,administration,research,ai,speech,ocr,realtime}/`) own database transactions, external API calls, and Realtime broadcasts.
4. **Persistence Layer (`supabase/migrations/**`)**:
   - Single canonical PostgreSQL database with explicit workspace scoping (`workspaces`, `workspace_memberships`, `care_relationships`), immutable approved records (`emr_versions`, `audit_log`), and hybrid vector/lexical chunk indexing (`document_chunks`).

---

## 3. Core Subsystem Architectures

### 3.1 Live Consultation & 3-Stage SSE AI Pipeline
1. **Dual-Mode Audio Capture**:
   - On Vercel (`@vercel/functions` `upgradeWebSocket`), browser `LiveTranscriptPanel` streams 16kHz PCM16 frames over `WS /api/clinical/[id]/speech/live` → Deepgram `wss://api.deepgram.com/v1/listen?model=nova-3-medical&language=multi` + `MEDICAL_KEYWORDS`.
   - Locally in `next dev` (if WS upgrade fails within 2000ms), `useScribeStream` calls `POST /api/stt/token` (minting a 60s Deepgram scoped key if `DEEPGRAM_PROJECT_ID` exists, or selecting 2.5s `chunked` upload to `POST /api/transcribe`), persisting every finalized utterance to `clinical_segments` via `POST /api/transcripts/upsert`.
2. **Coalesced Single-Flight Incremental Trigger**:
   - Finalized segments coalesce for `1200ms` (1 SSE extraction in flight, at most 1 pending queue wave) before invoking `POST /api/consultations/[id]/agents/stream`.
3. **3-Stage Coordinated SSE Pipeline**:
   - **Stage 1 (`Scribe Agent`):** Groq `llama-3.3-70b-versatile` (`temperature: 0.05`, JSON object) emits MediFlow delta operations (`set_fact`, `update_fact`, `retract_fact`, `mark_uncertain`), `gap_prompts`, `resolved_gap_ids`, and `icd_suggestions`. Server runs `applyClinicalDelta()` respecting `field_provenance[field].lockedByClinician === true` (clinician edits are never overwritten), updates `clinical_drafts`, appends `revision_diff_log`, and emits `scribe_delta`.
   - **Stage 2 (`Safety & Dosage Guard`):** Deterministic engine (`safety-rules.ts` combining MediFlow class cross-allergy + CliniQ 15 drug-drug interactions + age/dosage bounds) evaluates current medications vs allergies/DOB, upserts `safety_alerts`, and emits `safety_result`.
   - **Stage 3 (`Vernacular Care Translator`):** Triggered on `finalize` or explicit `"Generate Summary"` (`translate_only`), Groq produces a plain-language summary in `en` / `hi` / `hinglish` (`vernacular_summary`) with meal-time medication schedule and warning signs, enabling browser `window.speechSynthesis` TTS read-aloud.

```mermaid
sequenceDiagram
  participant Doc as Doctor Browser
  participant STT as WS Relay / Scoped Token
  participant DG as Deepgram Nova-3-Medical
  participant SSE as /api/consultations/[id]/agents/stream
  participant Groq as Groq (llama-3.3-70b)
  participant DB as PostgreSQL

  Doc->>STT: 250ms Audio Frames
  STT->>DG: Stream Audio + Medical Keyterms
  DG-->>Doc: Interim Text (Provisional)
  DG-->>STT: Final Segment
  STT->>DB: Persist clinical_segments
  Doc->>SSE: POST segmentIds (1.2s coalesced)
  SSE-->>Doc: event: agent_status (scribe running)
  SSE->>Groq: EXTRACT_DELTA_SYSTEM_PROMPT + delta + snapshot
  Groq-->>SSE: Operations + gap_prompts + icd_suggestions
  SSE->>DB: Merge non-locked fields, update field_provenance & diff log
  SSE-->>Doc: event: scribe_delta (EMR + Radar + Cross-Highlight IDs)
  SSE-->>Doc: event: safety_result (Allergy + Interaction + Dosage alerts)
  Doc->>SSE: Stop / Finalize (mode=finalize)
  SSE->>Groq: Vernacular Care Plan (en/hi/hinglish)
  SSE-->>Doc: event: translator_result (Patient summary + TTS ready)
```

### 3.2 Realtime Clinic Command Center
- **Constraint:** `supabase-server.ts` sets `httpOnly: true` auth cookies and `202610230001` revokes `anon` table reads on `patient_queue`.
- **Architecture:** Every mutation on `/api/queue`, `/api/care`, or `/api/clinical/[id]/approve` calls `broadcastQueueChange(workspaceId, { type, queueId, status, priority, at })` using `getSupabaseAdminClient().channel('clinic-queue:' + workspaceId).send(...)`.
- Browser clients (`ReceptionistDashboardClient`, `DoctorDashboardClient`, `PatientAppointmentsClient`) subscribe via `useClinicRealtime(workspaceId)` (plus `/api/queue/stream` SSE fallback) and re-fetch authorized data through authenticated API routes. **Zero PHI ever crosses the broadcast channel.**

### 3.3 Document Ingestion, Vision OCR & Hybrid RAG
- **Ingestion:** Existing V2 private upload (`clinical-documents` bucket) + `pdfjs-dist` worker (`scripts/document-parser-worker.mjs`) populates `document_chunks` (`page`, `offset_start`, `offset_end`, `text`).
- **Hybrid Search (`match_patient_knowledge`):** Migration `202612140001` adds `embedding vector(384)` + `search_tsv tsvector` + `pg_trgm` GIN index on `document_chunks`, ranking across BOTH `document_chunks` and approved `emr_versions`. When no embedding provider is active, `ts_rank_cd` + `similarity()` still delivers strong lexical/fuzzy retrieval cleanly.
- **Split-Pane PDF Page Jump:** `/api/patient-bot` returns `{ reply, citations: [{ ref, sourceId, sourceType, title, page, excerpt }] }`. Clicking `[SRC-N]` opens a 45% right drawer rendering page `N` via `pdfjs-dist` `<canvas>`.
- **Vision OCR:** `/api/prescription-scan` uses Groq multimodal (`meta-llama/llama-4-scout-17b-16e-instruct` with fallback to `OCR_VISION_MODEL`) returning reviewable medication drafts side-by-side with the uploaded image.

### 3.4 Cryptographic QR-Verified Prescriptions
- On approval (`POST /api/clinical/[id]/approve`), `emr_versions` is inserted once. A `BEFORE INSERT` trigger (`trg_emr_version_prepare_seal`) chains to the latest `audit_log.hash` and writes `verification_hash = sha256(prev | version_id | consultation_id | content_sha256 | reviewed_at)`.
- `approved-report.ts` embeds a QR DataURL (`qrcode`) pointing to `${APP_ORIGIN}/verify/${verification_hash}` in the A4 print footer.
- `GET /api/verify/[hash]` + `/verify/[hash]` exposes non-PHI authenticity status (`Verified Intact`, doctor name, timestamp, medication count).

---

## 4. Deployment Topology & Trade-Offs

- **Deployment Target:** Single Vercel project (`cliniqplus-v2`, region `bom1` Mumbai, Hobby free tier) + Supabase Mumbai (`vjlbulywfkixfdsibqgc`) + local `next dev --webpack`.
- **Key Trade-Offs:**
  1. *Modular Monolith vs Microservices:* Keeping SSE, WS relay, RAG, and REST in Next.js eliminates cross-service auth hops and fits free-tier Vercel + Supabase limits.
  2. *Server-Published Broadcast vs `postgres_changes`:* Avoids weakening `httpOnly` session cookies or opening `anon` RLS on `patient_queue`.
  3. *Dedicated Draft Columns vs Mutating `snapshot`:* Keeps V2's `private.validate_clinical_snapshot` 8-key RPC untouched while supporting rich provenance, diffs, ICD-10, and clinical radar.
  4. *Lexical+Vector Hybrid Function vs External Vector DB:* `pgvector` + `tsvector` + `pg_trgm` runs inside existing Supabase with zero extra cost and zero single-point-of-failure if embedding keys are absent.
