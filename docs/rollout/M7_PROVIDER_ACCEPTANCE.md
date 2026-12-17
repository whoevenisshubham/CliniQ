# M7 — Provider & OAuth Acceptance Framework

Separates offline CI verification from explicitly authorized live-provider acceptance:

| Layer | Scope | Current Status |
|---|---|---|
| **1. Unit & Offline Doubles** | `tests/unit/**` (`clinical-meaning`, `groq-acceptance-fixtures`, `speech-relay`, `oauth-preparation`) | **PASSED (48 files)** |
| **2. Isolated Supabase Integration** | `tests/integration/**` (`externalProviderCalls: 0`, offline Deepgram/Groq doubles) | **PASSED in CI** |
| **3. Hosted Preview Smoke** | Authenticated `/api/build`, `/api/demo/session`, `/consultations`, `/verify/[hash]` | **NOT RUN** (awaiting owner migration apply on `vjlbulywfkixfdsibqgc`) |
| **4. Live Provider & Realtime Acceptance** | Bounded connectivity probes (`deepgram_api_credentials`, `groq_text_completion`, `groq_ocr_model_discovery`), E2E STT/extraction/OCR, Google OAuth, remote Broadcast (`realtime:acceptance -- --live`) | **NOT RUN** (exact preview origin/ref, credential, spend, & opt-in gated) |

## Live Acceptance Procedures (Manual / Authorized Run)

### 1. Deepgram Live Mic Capture
1. Open `/consultations` in Chrome/Edge as `dr.arjun@cliniq.demo` (isolated demo session).
2. Grant microphone permission and speak synthetic Hinglish/English clinical turns (e.g., *"3 din se 102 F bukhar hai, Paracetamol 650 mg SOS"*).
3. Verify interim/final transcripts stream via `/api/clinical/[id]/speech/live` (or `/api/stt/token` fallback), segments persist to `clinical_segments`, and stopping capture does not duplicate final segments.

### 2. Groq AI 3-Agent Pipeline
1. Trigger extraction (`POST /api/consultations/[id]/agents/stream`) with `AI_TEXT_MODEL=openai/gpt-oss-20b`.
2. Confirm `Scribe` -> `Safety Guard` -> `Translator` SSE events arrive, clinician-locked fields are skipped, and `emr_versions` is sealed only upon explicit clinician approval (`POST /api/clinical/[id]/approve`).

### 3. Google OAuth Round-Trip
1. Click **Continue with Google** on `/login` (`POST /api/auth/google`).
2. Complete Google consent and verify `/auth/callback` establishes a `patient` principal with scoped demo `care_relationships` and never elevates to `doctor` or `admin`.
