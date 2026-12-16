import { randomUUID } from "node:crypto";
import { z } from "zod";
import { emptySnapshot, type ClinicalSnapshot, type Medication } from "@/lib/contracts/clinical";

type ClinicalVital = ClinicalSnapshot["vitals"][number];
import { normalizeMedicationsArray } from "@/lib/clinical/normalizeMedications";
import { buildClinicalSummary } from "@/lib/clinical/summaries";
import { errorResponse, HttpError, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";
import { parseZod, requireAuthContext, resolveAuthorizedConsultation, UUID_REGEX } from "@/lib/server/scope";

const VITAL_UNIT_DEFAULTS: Record<string, { unit: string }> = {
  bp_systolic: { unit: "mmHg" },
  bp_diastolic: { unit: "mmHg" },
  heart_rate: { unit: "bpm" },
  respiratory_rate: { unit: "breaths/min" },
  temperature: { unit: "°C" },
  spo2: { unit: "%" },
  weight: { unit: "kg" },
  height: { unit: "cm" },
  glucose: { unit: "mg/dL" },
  hba1c: { unit: "%" },
};

const EmrBodySchema = z.object({
  chief_complaint: z.string().max(8000).nullable().optional(),
  physical_examination: z.string().max(8000).nullable().optional(),
  symptoms: z.array(z.string().trim().min(1).max(500)).max(50).optional(),
  diagnosis: z.array(z.string().trim().min(1).max(500)).max(50).optional(),
  lab_tests_ordered: z.array(z.string().trim().min(1).max(500)).max(50).optional(),
  clinical_summary: z.string().max(8000).nullable().optional(),
  medications: z.array(z.record(z.string(), z.unknown())).max(30).optional(),
  vitals: z.union([z.record(z.string(), z.unknown()), z.array(z.record(z.string(), z.unknown()))]).optional(),
  icd_codes: z.array(z.unknown()).max(50).optional(),
  gap_prompts: z.array(z.unknown()).max(30).optional(),
  vernacular_summary: z.unknown().optional(),
  follow_up_due_at: z.string().nullable().optional(),
  locked_fields: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
  unlocked_fields: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
  expected_revision: z.number().int().min(0).optional(),
  patient_summary: z.string().nullable().optional(),
  missing_fields: z.array(z.string()).optional(),
});

function toStrictMedications(rawMeds: Array<Record<string, unknown>> | undefined): Medication[] {
  if (!rawMeds?.length) return [];
  return rawMeds
    .map((m): Medication | null => {
      const name = String(m.name ?? m.medication_name ?? "").trim().slice(0, 200);
      if (!name) return null;
      const rawId = typeof m.id === "string" && UUID_REGEX.test(m.id) ? m.id : randomUUID();
      const dose = typeof m.dose === "string" && m.dose.trim() ? m.dose.trim().slice(0, 1000) : typeof m.dosage === "string" && m.dosage.trim() ? m.dosage.trim().slice(0, 1000) : null;
      const frequency = typeof m.frequency === "string" && m.frequency.trim() ? m.frequency.trim().slice(0, 1000) : null;
      const duration = typeof m.duration === "string" && m.duration.trim() ? m.duration.trim().slice(0, 1000) : null;
      const route = typeof m.route === "string" && m.route.trim() ? m.route.trim().slice(0, 1000) : null;
      const instructions = typeof m.instructions === "string" && m.instructions.trim() ? m.instructions.trim().slice(0, 1000) : null;
      const unknownFields = (["dose", "frequency", "duration", "route"] as const).filter(
        (field) => ({ dose, frequency, duration, route })[field] === null
      );
      return { id: rawId, name, dose, frequency, duration, route, instructions, unknownFields };
    })
    .filter((m): m is Medication => m !== null)
    .slice(0, 30);
}

function toStrictVitals(rawVitals: Record<string, unknown> | Array<Record<string, unknown>> | undefined): ClinicalVital[] {
  if (!rawVitals) return [];
  const out: ClinicalVital[] = [];

  if (Array.isArray(rawVitals)) {
    for (const v of rawVitals) {
      const name = String(v.name ?? "") as ClinicalVital["name"];
      if (!(name in VITAL_UNIT_DEFAULTS)) continue;
      const num = typeof v.value === "number" ? v.value : Number(v.value);
      if (!Number.isFinite(num) || num < 0 || num > 10000) continue;
      const unit = (typeof v.unit === "string" && v.unit.trim() ? v.unit : VITAL_UNIT_DEFAULTS[name].unit) as ClinicalVital["unit"];
      out.push({
        name,
        value: num,
        unit,
        observedAt: typeof v.observedAt === "string" ? v.observedAt : null,
      });
    }
    return out.slice(0, 20);
  }

  const keyAliases: Record<string, ClinicalVital["name"]> = {
    bp_systolic: "bp_systolic",
    bp_diastolic: "bp_diastolic",
    heart_rate: "heart_rate",
    respiratory_rate: "respiratory_rate",
    temperature: "temperature",
    spo2: "spo2",
    weight: "weight",
    height: "height",
    glucose: "glucose",
    hba1c: "hba1c",
  };
  for (const [k, val] of Object.entries(rawVitals)) {
    const mapped = keyAliases[k];
    if (!mapped) continue;
    const rawNum = typeof val === "number" ? val : typeof val === "string" ? Number(val) : NaN;
    if (!Number.isFinite(rawNum) || rawNum < 0 || rawNum > 10000) continue;
    const value = mapped === "temperature" && rawNum > 50 ? Math.round(((rawNum - 32) * 5) / 9 * 10) / 10 : rawNum;
    out.push({
      name: mapped,
      value,
      unit: VITAL_UNIT_DEFAULTS[mapped].unit,
      observedAt: null,
    });
  }
  return out.slice(0, 20);
}

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    if (!UUID_REGEX.test(id)) {
      throw new HttpError(404, "NOT_FOUND", "Consultation not found.");
    }
    const { client, principal } = await requireAuthContext();
    if (principal.role !== "doctor") {
      throw new HttpError(404, "NOT_FOUND", "Consultation not found.");
    }

    const { data: visit } = await client
      .from("consultations")
      .select("id")
      .eq("id", id)
      .maybeSingle();
    if (!visit) {
      throw new HttpError(404, "NOT_FOUND", "Consultation not found.");
    }

    const { data: draft } = await client
      .from("clinical_drafts")
      .select("*")
      .eq("consultation_id", id)
      .maybeSingle();

    if (draft) {
      const snap = (draft.snapshot ?? emptySnapshot()) as ClinicalSnapshot;
      const medications = normalizeMedicationsArray(snap.medications ?? []);
      return privateJson({
        data: {
          snapshot: { ...snap, medications },
          icd_codes: draft.icd_codes ?? [],
          field_provenance: draft.field_provenance ?? {},
          gap_prompts: draft.gap_prompts ?? [],
          revision_diff_log: draft.revision_diff_log ?? [],
          vernacular_summary: draft.vernacular_summary ?? null,
          follow_up_due_at: draft.follow_up_due_at ?? null,
          revision: draft.revision,
          requiresReview: true,
          clinicalSummary: snap.clinical_summary ?? null,
        },
        emr: {
          ...snap,
          icd_codes: draft.icd_codes ?? [],
          gap_prompts: draft.gap_prompts ?? [],
        },
        meta: { requestId: crypto.randomUUID() },
      });
    }

    const { data: rows, error } = await client
      .from("emr_entries")
      .select("*")
      .eq("consultation_id", id)
      .order("created_at", { ascending: false })
      .limit(2);
    if (error) throw new HttpError(503, "RECORD_UNAVAILABLE", "Clinical records are temporarily unavailable.");
    if (!rows?.length) throw new HttpError(404, "NOT_FOUND", "Draft unavailable.");
    if (rows.length > 1) throw new HttpError(409, "HISTORY_RECONCILIATION_REQUIRED", "Multiple historical drafts require reconciliation.");

    const row = rows[0];
    const medications = normalizeMedicationsArray(row.medications);
    const snapshot = { ...row, medications };
    const summary =
      row.clinical_summary ??
      buildClinicalSummary({
        chief_complaint: row.chief_complaint,
        diagnosis_text: row.diagnosis,
        lab_tests_ordered: row.lab_tests_ordered,
        medications,
      });
    return privateJson({
      data: {
        snapshot,
        sourceMedications: row.medications,
        requiresReview: true,
        normalizationLimited: Array.isArray(row.medications) && row.medications.length > 50,
        clinicalSummary: summary,
        summaryKind: row.clinical_summary ? "persisted" : "deterministic_source_format",
      },
      emr: snapshot,
      meta: { requestId: crypto.randomUUID() },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

async function upsertClinicalDraft(consultationId: string, body: unknown, lockClinicianFields: boolean) {
  const { admin, principal } = await requireAuthContext();
  const consultation = await resolveAuthorizedConsultation(admin, principal, consultationId, "doctor_write");
  if (consultation.status === "completed") {
    throw new HttpError(409, "ENCOUNTER_CLOSED", "Approved consultations cannot be mutated; start an amendment instead.");
  }

  const input = parseZod(EmrBodySchema, body);
  const { data: existing } = await admin
    .from("clinical_drafts")
    .select("*")
    .eq("consultation_id", consultationId)
    .maybeSingle();

  if (
    input.expected_revision !== undefined &&
    existing &&
    typeof existing.revision === "number" &&
    existing.revision !== input.expected_revision
  ) {
    throw new HttpError(409, "REVISION_CONFLICT", "Clinical draft was updated elsewhere. Reload before saving.");
  }

  const prevSnap = (existing?.snapshot ?? emptySnapshot()) as ClinicalSnapshot;
  // Exact 8-key clinical_drafts.snapshot invariant preserved
  const nextSnapshot: ClinicalSnapshot = {
    chief_complaint:
      input.chief_complaint !== undefined
        ? input.chief_complaint?.trim() || null
        : prevSnap.chief_complaint,
    physical_examination:
      input.physical_examination !== undefined
        ? input.physical_examination?.trim() || null
        : prevSnap.physical_examination,
    symptoms: input.symptoms !== undefined ? input.symptoms : prevSnap.symptoms,
    diagnosis: input.diagnosis !== undefined ? input.diagnosis : prevSnap.diagnosis,
    medications: input.medications !== undefined ? toStrictMedications(input.medications) : prevSnap.medications,
    lab_tests_ordered: input.lab_tests_ordered !== undefined ? input.lab_tests_ordered : prevSnap.lab_tests_ordered,
    vitals: input.vitals !== undefined ? toStrictVitals(input.vitals) : prevSnap.vitals,
    clinical_summary:
      input.clinical_summary !== undefined
        ? input.clinical_summary?.trim() || null
        : prevSnap.clinical_summary,
  };

  const now = new Date().toISOString();
  const nextRevision = (existing?.revision ?? 0) + 1;
  const provenance = { ...((existing?.field_provenance as Record<string, unknown>) ?? {}) };
  const diffLog = Array.isArray(existing?.revision_diff_log) ? [...existing.revision_diff_log] : [];

  const keysToInspect: Array<keyof ClinicalSnapshot> = [
    "chief_complaint",
    "physical_examination",
    "symptoms",
    "diagnosis",
    "medications",
    "lab_tests_ordered",
    "vitals",
    "clinical_summary",
  ];
  const explicitLocked = new Set(input.locked_fields ?? []);
  const explicitUnlocked = new Set(input.unlocked_fields ?? []);
  const changedFields: string[] = [];

  for (const field of keysToInspect) {
    const changed = JSON.stringify(prevSnap[field]) !== JSON.stringify(nextSnapshot[field]);
    if (explicitUnlocked.has(field)) {
      const priorEntry = (provenance[field] as Record<string, unknown> | undefined) ?? {};
      provenance[field] = {
        ...priorEntry,
        lockedByClinician: false,
        unlockedAt: now,
        editorId: principal.id,
        revision: nextRevision,
      };
      if (changed) changedFields.push(field);
      continue;
    }
    if (changed || explicitLocked.has(field)) {
      if (changed) changedFields.push(field);
      provenance[field] = {
        sourceType: "clinician_observation",
        editorId: principal.id,
        recordedAt: now,
        revision: nextRevision,
        lockedByClinician: lockClinicianFields || explicitLocked.has(field),
      };
    }
  }

  if (changedFields.length) {
    for (const field of changedFields) {
      diffLog.push({
        field,
        action: "updated",
        summary: "Clinician edited",
        at: now,
        segmentIds: [],
      });
    }
  }

  const upsertRow = {
    consultation_id: consultationId,
    revision: nextRevision,
    snapshot: nextSnapshot,
    provenance: existing?.provenance ?? {},
    field_provenance: provenance,
    icd_codes: input.icd_codes !== undefined ? input.icd_codes : (existing?.icd_codes ?? []),
    gap_prompts: input.gap_prompts !== undefined ? input.gap_prompts : (existing?.gap_prompts ?? []),
    revision_diff_log: diffLog.slice(-100),
    vernacular_summary: input.vernacular_summary !== undefined ? input.vernacular_summary : (existing?.vernacular_summary ?? null),
    follow_up_due_at: input.follow_up_due_at !== undefined ? input.follow_up_due_at : (existing?.follow_up_due_at ?? null),
    updated_by: principal.id,
    updated_at: now,
  };

  const { data: saved, error } = await admin
    .from("clinical_drafts")
    .upsert(upsertRow, { onConflict: "consultation_id" })
    .select("*")
    .single();
  if (error) throw error;

  const { error: consultUpdErr } = await admin
    .from("consultations")
    .update({
      revision: (typeof consultation.revision === "number" ? consultation.revision : 0) + 1,
      chief_complaint: nextSnapshot.chief_complaint ?? consultation.chief_complaint,
    })
    .eq("id", consultationId);
  if (consultUpdErr) throw consultUpdErr;

  return {
    emr: {
      ...nextSnapshot,
      icd_codes: saved.icd_codes,
      gap_prompts: saved.gap_prompts,
      field_provenance: saved.field_provenance,
      revision_diff_log: saved.revision_diff_log,
      vernacular_summary: saved.vernacular_summary,
      follow_up_due_at: saved.follow_up_due_at,
      revision: saved.revision,
    },
    draft: saved,
  };
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    requireSameOrigin(request);
    const { id } = await params;
    const result = await upsertClinicalDraft(id, await readJson(request, 65536), false);
    return privateJson(result);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    requireSameOrigin(request);
    const { id } = await params;
    const result = await upsertClinicalDraft(id, await readJson(request, 65536), true);
    return privateJson(result);
  } catch (error) {
    return errorResponse(error);
  }
}
