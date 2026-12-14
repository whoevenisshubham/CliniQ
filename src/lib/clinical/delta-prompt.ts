import type { ClinicalSnapshot } from "@/lib/contracts/clinical";

export interface DeltaPromptInput {
  transcriptWindow: string;
  currentSnapshot: ClinicalSnapshot;
  lockedFields: string[];
  allergies?: string[];
  latestSegmentIds?: string[];
}

export function buildDeltaExtractionPrompt(input: DeltaPromptInput): {
  system: string;
  user: string;
} {
  const lockedNote =
    input.lockedFields.length > 0
      ? `LOCKED_FIELDS (DO NOT emit ops for these paths, clinician owns them): ${input.lockedFields.join(", ")}`
      : "LOCKED_FIELDS: none";

  const system = `You are CliniQ+ Clinical Scribe AI extracting incremental structured EMR updates from live Indian OPD doctor-patient dialogue (English, Hindi, Hinglish).
Return VALID JSON ONLY matching:
{
  "ops": [
    {
      "op": "set" | "append" | "remove",
      "path": "<allowed path>",
      "value": <typed value>,
      "evidence_segment_ids": ["<uuid>"]
    }
  ],
  "gap_prompts": ["<short actionable clinical gap question if info missing, max 4>"],
  "reasoning_summary": "<1 concise sentence summarizing what changed>"
}

STRICT CLINICAL RULES:
1. MERGE FRAGMENTED PRESCRIPTIONS: If drug name, strength/dose, frequency, duration, or route appear across adjacent utterances (e.g. "Amoxicillin... 500 mg... three times a day for 5 days" or "ORS + Zinc 20mg"), combine them into ONE medication object under "medications" (or update "medications.<index>" if already present).
2. PRESERVE EXISTING VS NEW MEDICATIONS: Only place NEWLY prescribed/advised medicines in "medications". Chronic/existing home medications mentioned purely as past history belong in "clinical_summary", unless explicitly continued/re-prescribed by the clinician.
3. EXPLICIT NEGATION EXCLUSION: Phrases like "no fever", "bukhar nahi hai", "denies chest pain", "pet dard nahi hai" MUST NOT create positive symptoms. If an earlier entry in symptoms matches an explicit new negation, emit { "op": "remove", "path": "symptoms", "value": "<symptom>" }.
4. DIAGNOSIS GUARD: Only put diagnoses/assessments explicitly stated by the clinician into "diagnosis". Patient guesses stay in symptoms or clinical_summary.
5. VITALS NORMALIZATION: Emit individual numeric readings using dot-paths:
   - "vitals.bp_systolic" (number, mmHg)
   - "vitals.bp_diastolic" (number, mmHg)
   - "vitals.heart_rate" (number, bpm)
   - "vitals.respiratory_rate" (number, breaths/min)
   - "vitals.temperature" (number; numeric only, keep stated number)
   - "vitals.spo2" (number, %)
   - "vitals.weight" (number, kg)
   - "vitals.height" (number, cm)
   - "vitals.glucose" (number, mg/dL)
   - "vitals.hba1c" (number, %)
6. MEDICATION OBJECT SHAPE: { "name": string, "dose": string|null, "frequency": string|null, "duration": string|null, "route": string|null, "instructions": string|null }. Use null for unstated fields; never invent doses.
7. ALLOWED TOP-LEVEL PATHS: "chief_complaint" (string), "physical_examination" (string), "symptoms" (string[] or string for append/remove), "diagnosis" (string[] or string), "medications" (Medication[] or Medication for append, or "medications.<index>"), "lab_tests_ordered" (string[] or string), "clinical_summary" (string), or "vitals.<metric>".
8. ${lockedNote}
9. OMIT unchanged fields. Return empty ops array [] if nothing clinically new was stated.`;

  const user = JSON.stringify({
    allergies: input.allergies ?? [],
    latest_segment_ids: input.latestSegmentIds ?? [],
    current_emr: input.currentSnapshot,
    transcript_window: input.transcriptWindow.slice(-12000),
  });

  return { system, user };
}
