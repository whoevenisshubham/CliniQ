# M7 — Hosted Preview Readiness (`cliniqplus-v2-preview`)

**Target Project Ref:** `vjlbulywfkixfdsibqgc` (`ap-south-1`, Free plan)  
**Source Branch:** `codex/v2-containment`  
**Status:** Prepared & verified in isolated CI; **remote apply requires explicit owner authorization**.

---

## 1. Migration Sequence & Status

| Migration | Scope | Isolated CI Status | Remote Preview Status (`vjlbulywfkixfdsibqgc`) |
|---|---|---|---|
| `001_domain.sql` .. `202610240001_care_owner_correction.sql` | Core clinical, identity isolation, RLS, documents, billing | **PASSED** (`prepare-isolated.mjs`) | Reconciled at `e04fbca` (`docs/rollout/accepted-schema.json`) |
| `202610250001` .. `202610290005` | Optional OCR, speech streaming, research, safety, extended streaming | **PASSED** (`rehearse-optional-upgrade.ts`) | Pending optional rollout review |
| `202612140001_unblock_and_upgrades.sql` | `pg_trgm`, `vector`, `clinical_drafts` metadata, `trg_emr_version_prepare_seal`, `match_patient_knowledge` | **PASSED** | Pending remote verification (manual SQL Editor apply reported in M5.5; unverified via CLI) |
| `202612140002_rich_portfolio_seed.sql` | Deterministic synthetic demo dataset (`is_demo = true`) | **PASSED** (excluded from empty-schema check) | Pending remote verification |
| `202612150001_atomic_consultation_create.sql` | `consultations.idempotency_key` + `create_consultation_atomic` RPC | **PASSED** | **PENDING** (New in M6) |
| `202612160001_isolated_demo_sessions.sql` | `demo_sessions`, `provision_demo_session`, `touch_demo_session`, `cleanup_demo_session`, `cleanup_expired_demo_sessions` | **PASSED** | **PENDING** (New in M7) |
| `202612160002_m7_1_demo_isolation_hardening.sql` | `auth_session_id` binding, baseline immutability, `demo_storage_cleanup_queue` | **PASSED** | **PENDING** (New in M7.1) |
| `202612160003_m7_2_session_binding.sql` | Mandatory non-null `auth_session_id`, unique active index, atomic `rotate_demo_session`, `SKIP LOCKED` cleanup outbox | **PASSED** | **PENDING** (New in M7.2) |

---

## 2. Required Environment Variables (Names Only)

- **Supabase:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
- **App Origin & Demo Isolation:** `APP_ORIGIN`, `NEXT_PUBLIC_APP_URL`, `DEMO_SESSION_SECRET` (optional; falls back to HMAC with `SUPABASE_SERVICE_ROLE_KEY`)
- **Deepgram Speech:** `DEEPGRAM_API_KEY`, `DEEPGRAM_PROJECT_ID` (optional), `AI_SPEECH_MODEL`, `AI_SPEECH_LANGUAGE`, `SPEECH_ENABLED`, `SPEECH_PROVIDER_VERIFIED`
- **Groq AI / OCR:** `GROQ_API_KEY`, `AI_TEXT_MODEL`, `OCR_VISION_MODEL`, `AI_ENABLED`, `OCR_ENABLED`, `OCR_PROVIDER_VERIFIED`
- **Google OAuth:** `GOOGLE_AUTH_ENABLED`, `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED`

---

## 3. Backup & Forward-Recovery Strategy

- **No Destructive Down-Migrations:** All M1–M7 migrations are additive (`ADD COLUMN IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, new `demo_sessions` table).
- **Pre-Apply Backup:** Capture a Supabase dashboard backup / `pg_dump --schema-only` before applying `202612150001` and `202612160001`.
- **Forward Recovery:** If an optional capability causes issues, disable feature flags (`SPEECH_ENABLED=false`, `OCR_ENABLED=false`, `AI_ENABLED=false`) without dropping columns or historical tables.
- **Demo Cleanup:** Call `SELECT public.cleanup_expired_demo_sessions(50);` via scheduled pg_cron or authenticated admin/CI job (not yet scheduled remotely).

---

## 4. Manual Owner Authorization Steps

1. Link project locally or open Supabase SQL Editor for `vjlbulywfkixfdsibqgc`:
   ```bash
   npx supabase link --project-ref vjlbulywfkixfdsibqgc
   ```
2. Apply pending additive migrations (`202612150001_atomic_consultation_create.sql`, `202612160001_isolated_demo_sessions.sql`) in order.
3. Run `npm run seed:demo` to link synthetic Auth users.
4. Verify postflight checks (`scripts/optional-rollout-postflight.sql` and `GET /api/build`).
