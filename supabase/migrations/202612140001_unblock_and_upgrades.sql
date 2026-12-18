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

-- Consultation & immutable approval intelligence columns (outside strict 8-key snapshot JSON)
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

-- BEFORE INSERT trigger respecting approved_immutable BEFORE UPDATE OR DELETE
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

REVOKE ALL ON FUNCTION private.prepare_emr_version_seal() FROM PUBLIC, anon, authenticated;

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

CREATE OR REPLACE FUNCTION public.optional_capabilities() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT '{"ocr":1,"speech":1,"speech_model_binding":1}'::jsonb $$;
REVOKE ALL ON FUNCTION public.optional_capabilities() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.optional_capabilities() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
