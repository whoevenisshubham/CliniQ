# 02 — CLINIQ+ V2 Low-Level Design: Database & Domain Model

**Parent Plan:** [00_MASTER_PROJECT_PLAN.md](00_MASTER_PROJECT_PLAN.md)
**Rule:** Preserve all 31 historical migrations (`001`..`202610290005`) intact. All changes are strictly additive via `202612140001` and `202612140002`.

---

## 1. Existing Schema Inventory (Verified from SQL)

### 1.1 Public Schema Tables
1. **Identity & Workspace Scope**:
   - `public.users` (`001` + `202610230001`): `id uuid PK`, `auth_user_id uuid UNIQUE FK -> auth.users`, `email text UNIQUE`, `role ('patient'|'doctor'|'receptionist'|'admin'|'nurse'|'research')`, `name`, `phone`, `language_pref ('en'|'hi'|'hinglish')`, `department`, `is_active boolean`, `avatar_url`, `created_at`, `updated_at`.
   - `public.patients` (`001` + `202610230001` + `202610230011`): `id uuid PK`, `user_id uuid FK -> users (nullable for walk-in unclaimed)`, `name`, `dob date (nullable)`, `gender ('M'|'F'|'Other')`, `blood_group`, `allergies text[]`, `chronic_conditions text[]`, `abha_id text UNIQUE`, `phone (nullable)`, `address`, `emergency_contact`, `family_id uuid`, `revision int`, `account_revision int`, `created_at`, `updated_at`.
   - `public.workspaces` (`202610230001`): `id uuid PK`, `name`, `time_zone ('Asia/Kolkata')`, `is_demo boolean`.
   - `public.workspace_memberships` (`202610230001` + `202610290001`): `(workspace_id, user_id) PK`, `role`, `status ('active'|'inactive')`, `revision int`.
   - `public.care_relationships` (`202610230001`): `id uuid PK`, `patient_id`, `workspace_id`, `provider_id`, `scope ('clinical'|'intake')`, `granted_by`, `granted_at`, `revoked_at`, `revision int`.
2. **Clinical Encounters, Drafts, Immutable Approvals & Rx**:
   - `public.consultations` (`001` + `002_supp` + `202610230001` + `202610230003`): `id uuid PK`, `doctor_id`, `patient_id`, `workspace_id`, `started_at`, `ended_at`, `status ('active'|'completed'|'draft'|'cancelled')`, `consultation_type ('general'|'followup'|'emergency'|'triage'|'teleconsult')`, `chief_complaint`, `consent_recorded`, `consent_timestamp`, `fhir_bundle jsonb`, `mode`, `duration_sec`, `full_transcript`, `word_count`, `location`, `revision int`, `finalized_revision int`, `amendment_of uuid`.
   - `public.clinical_drafts` (`202610230003`): `consultation_id uuid PK`, `revision int`, `snapshot jsonb` (**STRICT 8 KEYS**), `provenance jsonb`, `updated_by uuid`, `updated_at`.
   - `public.clinical_segments` (`202610230003` + `202610270001`): `id uuid PK`, `consultation_id`, `sequence int (0..999)`, `text (1..8000)`, `speaker ('clinician'|'patient'|'unknown')`, `language ('en'|'hi'|'Hinglish'|'unknown')`, `start_ms int`, `end_ms int`, `source_type ('typed'|'speech')`, `created_by`, `created_at`.
   - `public.emr_versions` (`202610230003`): `id uuid PK`, `consultation_id`, `version_no int`, `snapshot jsonb`, `field_provenance jsonb`, `reviewed_by`, `reviewed_at`, `source_revision int`, `content_sha256 text`, `acknowledgements jsonb`, `amended_from_id uuid`.
   - `public.clinical_proposals` (`202610230004`): AI candidate operations + source snapshots + status (`pending`, `applied`, `superseded`, `rejected`).
   - `public.clinical_operations` (`202610230003`): `(actor_id, operation_key) PK`, `request jsonb`, `response jsonb`.
   - `public.prescriptions` (`001` + `002_supp` + `202610230003`): `id uuid PK`, `consultation_id`, `patient_id`, `doctor_id`, `approved_emr_version_id`, `medication_item_id`, `medication_name`, `dosage`, `frequency`, `duration`, `route`, `instructions`, `unknown_fields jsonb`, `brand_name`, `brand_price`, `generic_name`, `generic_price`, `jan_aushadhi_available`, `jan_aushadhi_price`, `jan_aushadhi_store`, `monthly_savings`, `status`, `prescribed_at`.
   - *(Legacy compatibility tables preserved from `001`)*: `public.transcripts`, `public.emr_entries`.
3. **Safety, Billing, Continuity & Consent**:
   - `public.safety_alerts` (`001`): `id uuid PK`, `consultation_id`, `alert_type`, `severity`, `title`, `description`, `drug_a`, `drug_b`, `mechanism`, `alternatives text[]`, `acknowledged`, `acknowledged_by`, `override_reason`, `created_at`.
   - `public.illustrative_tariffs` (`202610230012`), `public.billing_drafts` (`001` + `202610230012`), `public.billing_revisions` (`202610230012`).
   - `public.medication_schedules`, `public.adherence_events`, `public.adherence_event_revisions`, `public.notifications` (`202610230003` + `202610230010`).
   - `public.family_members` (`002_family_members` + `202610230011`): `id`, `patient_id`, `name`, `relation`, `age`, `gender`, `conditions text[]`, `deceased`, `is_patient`, `parent_id`, `generation`, `archived_at`.
   - `public.consent_records`, `public.data_consents`, `public.health_scores` (`002_supplementary` + `202610230011`).
4. **Queue, Appointments & Documents**:
   - `public.patient_queue` (`004_receptionist` + `202610230003` + `202610230006`) & `public.queue_vital_events` (`202610230006`).
   - `public.availability_slots` & `public.appointments` (`002_supp` + `202610230006`).
   - `public.documents`, `public.document_versions`, `public.document_grants`, `public.document_chunks`, `public.document_jobs`, `public.upload_operations`, `public.document_mutations`, `public.document_results` (`202610230001`..`0002`).
5. **Audit, AI & Speech Logs**:
   - `public.audit_log` (`001` + `202610230003`): append-only hash chain (`hash`, `previous_hash`, `sequence_no`, `operation_key`, `event_version`).
   - `public.ai_threads`, `public.provider_budgets`, `public.provider_attempts`, `public.provider_allowances`, `public.speech_operations`, `public.speech_allowances`.
6. **Private Schema Tables & Helpers (`private.*`)**:
   - `private.admin_operations`, `private.research_permissions`, `private.research_authorizations`, `private.research_operations`, `private.research_releases`, `private.safety_reviews`, `private.safety_presentations`, `private.worker_observations`.
   - Key SQL Functions/Triggers: `private.current_app_user_id()`, `private.has_workspace_role()`, `private.owns_patient()`, `private.can_treat()`, `private.can_read_document()`, `private.validate_clinical_snapshot(jsonb)`, `private.immutable_approved()`, `private.check_family_parent()`, `public.clinical_mutate()`, `public.care_mutate()`, `public.continuity_mutate()`, `public.patient_account_mutate()`, `public.illustrative_billing_review()`.

---

## 2. Canonical Entity-Relationship Diagram

```mermaid
erDiagram
  users ||--o| patients : "user_id (nullable walk-in)"
  workspaces ||--o{ workspace_memberships : "has"
  users ||--o{ workspace_memberships : "assigned"
  patients ||--o{ care_relationships : "scoped access"
  users ||--o{ care_relationships : "provider_id"
  patients ||--o{ consultations : "subject"
  users ||--o{ consultations : "doctor_id"
  consultations ||--|| clinical_drafts : "draft revision"
  consultations ||--o{ clinical_segments : "transcript utterances"
  consultations ||--o{ emr_versions : "immutable approvals"
  emr_versions ||--o{ prescriptions : "approved_emr_version_id"
  consultations ||--o{ safety_alerts : "detected risks"
  consultations ||--o| billing_drafts : "itemized bill"
  consultations ||--o{ audit_log : "SHA-256 chain"
  patients ||--o{ family_members : "parent_id tree"
  patients ||--o{ documents : "private vault"
  documents ||--o{ document_versions : "immutable bytes"
  document_versions ||--o{ document_chunks : "pgvector + FTS"
  patients ||--o{ patient_queue : "triage & queue"
  patients ||--o{ appointments : "bookings"
  prescriptions ||--o| medication_schedules : "reminders"
  medication_schedules ||--o{ adherence_events : "taken/missed"
```

---

## 3. Critical Database Constraints & Design Rules

1. **`validate_clinical_snapshot` Exact 8-Key Rule (`202610230003`):**
   - `clinical_drafts.snapshot` MUST contain ONLY: `chief_complaint`, `physical_examination`, `symptoms`, `diagnosis`, `medications`, `lab_tests_ordered`, `vitals`, `clinical_summary`.
   - Medication objects MUST contain ONLY 8 keys: `id` (UUID), `name`, `dose`, `frequency`, `duration`, `route`, `instructions`, `unknownFields`.
   - Vital objects MUST contain ONLY 4 keys: `name` (`bp_systolic | bp_diastolic | heart_rate | respiratory_rate | temperature | spo2 | weight | height | glucose | hba1c`), `value`, `unit` (validated per metric), `observedAt`.
2. **`approved_immutable` Trigger on `emr_versions` (`202610230003` line 261):**
   - Any `UPDATE` or `DELETE` on `public.emr_versions` throws `APPROVED_IMMUTABLE`.
   - Therefore `verification_hash`, `audit_chain_prev`, `icd_codes`, `vernacular_summary`, and `follow_up_due_at` MUST be written at `INSERT` time via a `BEFORE INSERT` trigger (`private.prepare_emr_version_seal()`).
3. **`care_relationships` & `REVOKE ALL` Enforcement (`202610230001`):**
   - `anon` and `authenticated` have no direct table `SELECT` on legacy tables (`users`, `patients`, `consultations`, `patient_queue`, etc.). Server API routes authorize via `resolvePrincipal()` and query via `getSupabaseAdminClient()` or scoped RPCs.

---

## 4. Additive Migrations Specification

### 4.1 `supabase/migrations/202612140001_unblock_and_upgrades.sql`
```sql
BEGIN;

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Hybrid RAG columns & indexes
ALTER TABLE public.document_chunks
  ADD COLUMN IF NOT EXISTS embedding vector(384),
  ADD COLUMN IF NOT EXISTS search_tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', text)) STORED;

CREATE INDEX IF NOT EXISTS idx_document_chunks_tsv ON public.document_chunks USING GIN (search_tsv);
CREATE INDEX IF NOT EXISTS idx_document_chunks_trgm ON public.document_chunks USING GIN (text gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_document_chunks_embedding ON public.document_chunks USING hnsw (embedding vector_cosine_ops) WHERE embedding IS NOT NULL;

-- Consultation & immutable approval intelligence columns (OUTSIDE snapshot JSON!)
ALTER TABLE public.clinical_drafts
  ADD COLUMN IF NOT EXISTS icd_codes jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS field_provenance jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS gap_prompts jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS revision_diff_log jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS vernacular_summary jsonb,
  ADD COLUMN IF NOT EXISTS follow_up_due_at timestamptz;

ALTER TABLE public.emr_versions
  ADD COLUMN IF NOT EXISTS icd_codes jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS verification_hash text,
  ADD COLUMN IF NOT EXISTS audit_chain_prev text,
  ADD COLUMN IF NOT EXISTS vernacular_summary jsonb,
  ADD COLUMN IF NOT EXISTS follow_up_due_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS idx_emr_versions_verification_hash
  ON public.emr_versions(verification_hash) WHERE verification_hash IS NOT NULL;

-- BEFORE INSERT trigger respecting approved_immutable BEFORE UPDATE/DELETE
CREATE OR REPLACE FUNCTION private.prepare_emr_version_seal()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, extensions AS $$
DECLARE
  d public.clinical_drafts;
  prev_hash text;
BEGIN
  SELECT * INTO d FROM public.clinical_drafts WHERE consultation_id = NEW.consultation_id;
  IF FOUND THEN
    IF NEW.icd_codes = '[]'::jsonb AND d.icd_codes IS NOT NULL THEN NEW.icd_codes := d.icd_codes; END IF;
    IF NEW.vernacular_summary IS NULL AND d.vernacular_summary IS NOT NULL THEN NEW.vernacular_summary := d.vernacular_summary; END IF;
    IF NEW.follow_up_due_at IS NULL AND d.follow_up_due_at IS NOT NULL THEN NEW.follow_up_due_at := d.follow_up_due_at; END IF;
    IF d.field_provenance IS NOT NULL AND d.field_provenance <> '{}'::jsonb THEN
      NEW.field_provenance := COALESCE(NEW.field_provenance, '{}'::jsonb) || d.field_provenance;
    END IF;
  END IF;
  IF NEW.audit_chain_prev IS NULL THEN
    SELECT hash INTO prev_hash FROM public.audit_log
    WHERE consultation_id = NEW.consultation_id AND hash IS NOT NULL
    ORDER BY timestamp DESC, sequence_no DESC NULLS LAST LIMIT 1;
    NEW.audit_chain_prev := COALESCE(prev_hash, repeat('0', 64));
  END IF;
  IF NEW.verification_hash IS NULL THEN
    NEW.verification_hash := encode(extensions.digest(convert_to(
      NEW.audit_chain_prev || '|' || NEW.id::text || '|' || NEW.consultation_id::text || '|' ||
      COALESCE(NEW.content_sha256, '') || '|' || NEW.reviewed_at::text, 'UTF8'), 'sha256'), 'hex');
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_emr_version_prepare_seal ON public.emr_versions;
CREATE TRIGGER trg_emr_version_prepare_seal
  BEFORE INSERT ON public.emr_versions FOR EACH ROW EXECUTE FUNCTION private.prepare_emr_version_seal();

-- Demo markers & BillingClient payment fields
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS is_demo boolean NOT NULL DEFAULT false;
ALTER TABLE public.patients ADD COLUMN IF NOT EXISTS is_demo boolean NOT NULL DEFAULT false;
ALTER TABLE public.consultations ADD COLUMN IF NOT EXISTS is_demo boolean NOT NULL DEFAULT false;
ALTER TABLE public.billing_drafts
  ADD COLUMN IF NOT EXISTS discount numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS insurance_name text,
  ADD COLUMN IF NOT EXISTS insurance_covered numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS patient_payable numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('paid','pending','partial','insurance-pending')),
  ADD COLUMN IF NOT EXISTS payment_method text,
  ADD COLUMN IF NOT EXISTS receipt_no text;

-- Hybrid RAG function (pgvector + tsvector + pg_trgm across documents and approved visits)
CREATE OR REPLACE FUNCTION public.match_patient_knowledge(
  p_patient_id uuid, p_query text, p_embedding vector(384) DEFAULT NULL, p_limit int DEFAULT 8
)
RETURNS TABLE (source_id uuid, source_type text, title text, page int, excerpt text, created_at timestamptz, score double precision)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, extensions AS $$
  WITH doc_hits AS (
    SELECT d.id AS source_id, 'document'::text AS source_type, d.title, dc.page, dc.text AS excerpt, dv.created_at,
      (CASE WHEN p_embedding IS NOT NULL AND dc.embedding IS NOT NULL THEN (1.0 - (dc.embedding <=> p_embedding)) * 0.65 ELSE 0.0 END
       + COALESCE(ts_rank_cd(dc.search_tsv, plainto_tsquery('english', p_query)), 0.0) * 0.50
       + COALESCE(similarity(dc.text, p_query), 0.0) * 0.35)::double precision AS score
    FROM public.document_chunks dc
    JOIN public.documents d ON d.id = dc.document_id
    JOIN public.document_versions dv ON dv.id = dc.version_id
    WHERE d.patient_id = p_patient_id AND d.deleted_at IS NULL AND d.status = 'ready' AND d.current_version_id = dc.version_id
  ),
  emr_hits AS (
    SELECT ev.id AS source_id, 'approved_visit'::text AS source_type,
      COALESCE(ev.snapshot->>'chief_complaint', 'Approved Consultation') AS title, 1 AS page,
      LEFT(CONCAT_WS(' | ', 'Complaint: '||COALESCE(ev.snapshot->>'chief_complaint',''), 'Diagnosis: '||COALESCE(ev.snapshot->>'diagnosis',''), 'Medications: '||COALESCE(ev.snapshot->>'medications',''), 'Summary: '||COALESCE(ev.snapshot->>'clinical_summary','')), 1200) AS excerpt,
      ev.reviewed_at AS created_at,
      (COALESCE(ts_rank_cd(to_tsvector('english', COALESCE(ev.snapshot::text,'')), plainto_tsquery('english', p_query)), 0.0) * 0.60
       + COALESCE(similarity(COALESCE(ev.snapshot::text,''), p_query), 0.0) * 0.40)::double precision AS score
    FROM public.emr_versions ev JOIN public.consultations c ON c.id = ev.consultation_id
    WHERE c.patient_id = p_patient_id
  ),
  combined AS (SELECT * FROM doc_hits UNION ALL SELECT * FROM emr_hits)
  SELECT source_id, source_type, title, page, excerpt, created_at, score
  FROM combined ORDER BY score DESC, created_at DESC LIMIT GREATEST(1, LEAST(p_limit, 20));
$$;

REVOKE ALL ON FUNCTION public.match_patient_knowledge(uuid, text, vector, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_patient_knowledge(uuid, text, vector, int) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.optional_capabilities() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT '{"ocr":1,"speech":1}'::jsonb $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
```

---

## 5. Seed Strategy (`202612140002_rich_portfolio_seed.sql` + `scripts/seed-rich-demo.mjs`)

- **Deterministic UUIDs** (`is_demo = true`) for 1 demo workspace, 2 doctors (`Dr. Arjun Sharma`, `Dr. Kavita Rao`), 1 receptionist (`Priya Nair`), 1 admin (`Vikram Mehta`), 1 researcher (`Dr. Meera Iyer`), and 6 patients (`Priya Sharma`, `Ramesh Patel`, `Anita Verma`, `Suresh Kumar`, `Meera Singh`, `Vikram Malhotra`).
- `scripts/seed-rich-demo.mjs` idempotently creates Auth users via `supabaseAdmin.auth.admin` and links `public.users.auth_user_id`, then upserts:
  * 3–4 historical approved `emr_versions` per flagship patient (showing real BP `154/96 → 138/86` & HbA1c `9.2% → 7.6%` trajectories for Digital Twin Recharts).
  * Active consultations + starter segments for immediate STT/SSE demo.
  * 4-generation `family_members` trees (`parent_id` linked).
  * `patient_queue` + `queue_vital_events` + `appointments` + `availability_slots`.
  * `prescriptions` + `medication_schedules` + 14-day `adherence_events`.
  * `safety_alerts` (`Warfarin + Aspirin`, `Penicillin` cross-allergy), `illustrative_tariffs` + `billing_drafts`, `documents` + `document_chunks`, and chained `audit_log`.
