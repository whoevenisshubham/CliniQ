import type { ClinicalSnapshot, Medication } from "@/lib/contracts/clinical";
import type { EMREntry, Vitals } from "@/lib/types";

function newUuid(): string {
  return globalThis.crypto.randomUUID();
}

export type ClinicalVital = ClinicalSnapshot["vitals"][number];

export type FieldActionBadge = "added" | "updated" | "locked" | "unchanged";

export interface FieldProvenanceEntry {
  segmentIds: string[];
  updatedAt: string;
  source: "ai" | "clinician";
  lockedByClinician: boolean;
  badge: FieldActionBadge;
}

export interface RevisionDiffEntry {
  field: string;
  action: "added" | "updated" | "skipped_locked" | "removed";
  summary: string;
  at: string;
  segmentIds: string[];
}

export interface EmrDeltaOp {
  op: "set" | "append" | "remove";
  path: string;
  value?: unknown;
  evidence_segment_ids?: string[];
}

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const UUID_RE = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

const VITAL_UNIT_MAP: Record<ClinicalVital["name"], ClinicalVital["unit"][]> = {
  bp_systolic: ["mmHg"],
  bp_diastolic: ["mmHg"],
  heart_rate: ["bpm"],
  respiratory_rate: ["breaths/min"],
  temperature: ["°C", "°F"],
  spo2: ["%"],
  weight: ["kg"],
  height: ["cm"],
  glucose: ["mg/dL", "mmol/L"],
  hba1c: ["%"],
};

function cleanString(v: unknown, maxLen = 8000): string | null {
  if (typeof v !== "string") return null;
  const trimmed = v.trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}

function cleanStringList(v: unknown, maxItems = 50): string[] {
  const rawList = Array.isArray(v) ? v : typeof v === "string" ? [v] : [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of rawList) {
    const str = cleanString(item, 500);
    if (!str) continue;
    const norm = str.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    result.push(str);
    if (result.length >= maxItems) break;
  }
  return result;
}

export function toStrictMedication(raw: unknown, existing?: Medication): Medication | null {
  if (typeof raw === "string") {
    const name = raw.trim().slice(0, 200);
    if (!name) return null;
    return {
      id: existing?.id ?? newUuid(),
      name,
      dose: existing?.dose ?? null,
      frequency: existing?.frequency ?? null,
      duration: existing?.duration ?? null,
      route: existing?.route ?? null,
      instructions: existing?.instructions ?? null,
      unknownFields: (["dose", "frequency", "duration", "route"] as const).filter(
        (k) => !(existing?.[k])
      ),
    };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const name = cleanString(rec.name ?? rec.medication_name ?? rec.drug ?? existing?.name, 200);
  if (!name) return null;

  const id =
    typeof rec.id === "string" && UUID_RE.test(rec.id)
      ? rec.id
      : existing?.id && UUID_RE.test(existing.id)
      ? existing.id
      : newUuid();

  const dose = cleanString(rec.dose ?? rec.dosage ?? rec.strength, 1000) ?? existing?.dose ?? null;
  const frequency = cleanString(rec.frequency ?? rec.freq, 1000) ?? existing?.frequency ?? null;
  const duration = cleanString(rec.duration ?? rec.days, 1000) ?? existing?.duration ?? null;
  const route = cleanString(rec.route ?? rec.ROA, 1000) ?? existing?.route ?? null;
  const instructions = cleanString(rec.instructions ?? rec.sig, 1000) ?? existing?.instructions ?? null;

  const unknownFields = (["dose", "frequency", "duration", "route"] as const).filter((f) => {
    const val = { dose, frequency, duration, route }[f];
    return val === null;
  });

  return { id, name, dose, frequency, duration, route, instructions, unknownFields };
}

function normalizeVitalEntry(
  metric: string,
  rawValue: unknown,
  rawUnit?: unknown,
  nowIso?: string
): ClinicalVital | null {
  if (UNSAFE_KEYS.has(metric) || !Object.hasOwn(VITAL_UNIT_MAP, metric)) return null;
  const name = metric as ClinicalVital["name"];
  let num = typeof rawValue === "number" ? rawValue : typeof rawValue === "string" ? Number(rawValue) : NaN;
  if (!Number.isFinite(num) || num < 0 || num > 10000) return null;

  const allowedUnits = VITAL_UNIT_MAP[name];
  let unit = allowedUnits[0];
  if (typeof rawUnit === "string" && (allowedUnits as string[]).includes(rawUnit.trim())) {
    unit = rawUnit.trim() as ClinicalVital["unit"];
  } else if (name === "temperature" && num > 45) {
    // Convert Fahrenheit (> 45) to canonical °C or preserve °F cleanly
    unit = "°F";
    num = Math.round(num * 10) / 10;
  }

  return {
    name,
    value: Math.round(num * 100) / 100,
    unit,
    observedAt: nowIso ?? null,
  };
}

function cloneSnapshot(s: ClinicalSnapshot): ClinicalSnapshot {
  return {
    chief_complaint: s.chief_complaint ?? null,
    physical_examination: s.physical_examination ?? null,
    symptoms: [...(s.symptoms ?? [])],
    diagnosis: [...(s.diagnosis ?? [])],
    medications: (s.medications ?? []).map((m) => ({
      ...m,
      unknownFields: [...(m.unknownFields ?? [])],
    })),
    lab_tests_ordered: [...(s.lab_tests_ordered ?? [])],
    vitals: (s.vitals ?? []).map((v) => ({ ...v })),
    clinical_summary: s.clinical_summary ?? null,
  };
}

export function applyEmrDeltaOps(params: {
  currentSnapshot: ClinicalSnapshot;
  currentProvenance?: Record<string, FieldProvenanceEntry>;
  ops: EmrDeltaOp[];
  defaultSegmentIds?: string[];
  nowIso?: string;
}): {
  snapshot: ClinicalSnapshot;
  provenance: Record<string, FieldProvenanceEntry>;
  diffs: RevisionDiffEntry[];
  lockedConflicts: string[];
  changedFields: string[];
} {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const next = cloneSnapshot(params.currentSnapshot);
  const provenance: Record<string, FieldProvenanceEntry> = { ...(params.currentProvenance ?? {}) };
  const diffs: RevisionDiffEntry[] = [];
  const lockedConflicts: string[] = [];
  const changedSet = new Set<string>();

  for (const op of params.ops) {
    if (!op || typeof op.path !== "string") continue;
    const segments = op.path.split(".").filter(Boolean);
    if (segments.length === 0 || segments.some((seg) => UNSAFE_KEYS.has(seg))) continue;

    const topField = segments[0];
    const segIds = (op.evidence_segment_ids?.length ? op.evidence_segment_ids : params.defaultSegmentIds ?? []).filter(
      (id) => UUID_RE.test(id)
    );

    if (provenance[topField]?.lockedByClinician) {
      lockedConflicts.push(topField);
      diffs.push({
        field: topField,
        action: "skipped_locked",
        summary: `Skipped AI update to clinician-locked "${topField}"`,
        at: nowIso,
        segmentIds: segIds,
      });
      continue;
    }

    const markChanged = (field: string, hadPriorValue: boolean, summary: string, actionOverride?: RevisionDiffEntry["action"]) => {
      const action: RevisionDiffEntry["action"] = actionOverride ?? (hadPriorValue ? "updated" : "added");
      changedSet.add(field);
      const prevSegs = provenance[field]?.segmentIds ?? [];
      provenance[field] = {
        segmentIds: Array.from(new Set([...prevSegs, ...segIds])).slice(-20),
        updatedAt: nowIso,
        source: "ai",
        lockedByClinician: false,
        badge: hadPriorValue ? "updated" : "added",
      };
      diffs.push({ field, action, summary, at: nowIso, segmentIds: segIds });
    };

    if (topField === "chief_complaint" || topField === "physical_examination" || topField === "clinical_summary") {
      const prev = next[topField];
      if (op.op === "remove") {
        if (prev) {
          next[topField] = null;
          markChanged(topField, true, `Cleared ${topField.replaceAll("_", " ")}`, "removed");
        }
        continue;
      }
      const incoming = cleanString(op.value);
      if (!incoming) continue;
      if (op.op === "append" && prev) {
        if (!prev.toLowerCase().includes(incoming.toLowerCase())) {
          next[topField] = `${prev}; ${incoming}`.slice(0, 8000);
          markChanged(topField, true, `Appended "${incoming.slice(0, 60)}"`);
        }
      } else if (prev !== incoming) {
        next[topField] = incoming;
        markChanged(topField, Boolean(prev), `${prev ? "Updated" : "Added"} "${incoming.slice(0, 60)}"`);
      }
      continue;
    }

    if (topField === "symptoms" || topField === "diagnosis" || topField === "lab_tests_ordered") {
      const prevList = next[topField];
      const hadPrior = prevList.length > 0;
      const incomingList = cleanStringList(op.value);

      if (op.op === "remove") {
        const removeSet = new Set(incomingList.map((s) => s.toLowerCase()));
        const filtered = prevList.filter((item) => !removeSet.has(item.toLowerCase()));
        if (filtered.length !== prevList.length) {
          next[topField] = filtered;
          markChanged(topField, true, `Removed ${incomingList.join(", ")}`, "removed");
        }
        continue;
      }

      if (op.op === "set" && Array.isArray(op.value)) {
        const merged = cleanStringList(op.value);
        if (JSON.stringify(merged) !== JSON.stringify(prevList)) {
          next[topField] = merged;
          markChanged(topField, hadPrior, `Set ${merged.length} item(s)`);
        }
        continue;
      }

      // Default append + case-insensitive dedup
      const existingLower = new Set(prevList.map((s) => s.toLowerCase()));
      const added: string[] = [];
      for (const item of incomingList) {
        if (!existingLower.has(item.toLowerCase()) && next[topField].length < 50) {
          existingLower.add(item.toLowerCase());
          next[topField].push(item);
          added.push(item);
        }
      }
      if (added.length > 0) {
        markChanged(topField, hadPrior, `Added ${added.join(", ")}`);
      }
      continue;
    }

    if (topField === "medications") {
      const hadPrior = next.medications.length > 0;

      if (segments.length === 2 && /^\d+$/.test(segments[1])) {
        const idx = Number(segments[1]);
        if (idx >= 0 && idx < next.medications.length) {
          if (op.op === "remove") {
            const removed = next.medications.splice(idx, 1)[0];
            markChanged("medications", true, `Removed ${removed.name}`, "removed");
            continue;
          }
          const updated = toStrictMedication(op.value, next.medications[idx]);
          if (updated && JSON.stringify(updated) !== JSON.stringify(next.medications[idx])) {
            next.medications[idx] = updated;
            markChanged("medications", true, `Updated ${updated.name}`);
          }
        }
        continue;
      }

      const rawItems = Array.isArray(op.value) ? op.value : op.value ? [op.value] : [];
      if (op.op === "remove") {
        const namesToRemove = new Set(
          rawItems
            .map((r) => (typeof r === "string" ? r : String((r as Record<string, unknown>)?.name ?? "")))
            .map((n) => n.trim().toLowerCase())
            .filter(Boolean)
        );
        const before = next.medications.length;
        next.medications = next.medications.filter((m) => !namesToRemove.has(m.name.toLowerCase()));
        if (next.medications.length !== before) {
          markChanged("medications", true, `Removed ${Array.from(namesToRemove).join(", ")}`, "removed");
        }
        continue;
      }

      let changedMed = false;
      const summaryParts: string[] = [];
      for (const rawItem of rawItems) {
        const candidate = toStrictMedication(rawItem);
        if (!candidate) continue;
        const matchIdx = next.medications.findIndex(
          (m) => m.name.toLowerCase() === candidate.name.toLowerCase()
        );
        if (matchIdx >= 0) {
          const merged = toStrictMedication(rawItem, next.medications[matchIdx]);
          if (merged && JSON.stringify(merged) !== JSON.stringify(next.medications[matchIdx])) {
            next.medications[matchIdx] = merged;
            changedMed = true;
            summaryParts.push(`updated ${merged.name}`);
          }
        } else if (next.medications.length < 30) {
          next.medications.push(candidate);
          changedMed = true;
          summaryParts.push(`added ${candidate.name}`);
        }
      }
      if (changedMed) {
        markChanged("medications", hadPrior, summaryParts.join("; "));
      }
      continue;
    }

    if (topField === "vitals") {
      const hadPrior = next.vitals.length > 0;
      if (segments.length === 2) {
        const metricName = segments[1];
        if (op.op === "remove") {
          const before = next.vitals.length;
          next.vitals = next.vitals.filter((v) => v.name !== metricName);
          if (next.vitals.length !== before) {
            markChanged("vitals", true, `Cleared ${metricName}`, "removed");
          }
          continue;
        }
        const vital = normalizeVitalEntry(metricName, op.value, undefined, nowIso);
        if (!vital) continue;
        const idx = next.vitals.findIndex((v) => v.name === vital.name);
        if (idx >= 0) {
          if (next.vitals[idx].value !== vital.value || next.vitals[idx].unit !== vital.unit) {
            next.vitals[idx] = vital;
            markChanged("vitals", true, `${vital.name}: ${vital.value} ${vital.unit}`);
          }
        } else if (next.vitals.length < 20) {
          next.vitals.push(vital);
          markChanged("vitals", hadPrior, `${vital.name}: ${vital.value} ${vital.unit}`);
        }
        continue;
      }

      // Handle object/array of vitals
      const entries: ClinicalVital[] = [];
      if (Array.isArray(op.value)) {
        for (const item of op.value) {
          if (item && typeof item === "object") {
            const rec = item as Record<string, unknown>;
            const v = normalizeVitalEntry(String(rec.name ?? ""), rec.value, rec.unit, nowIso);
            if (v) entries.push(v);
          }
        }
      } else if (op.value && typeof op.value === "object") {
        for (const [k, val] of Object.entries(op.value as Record<string, unknown>)) {
          const v = normalizeVitalEntry(k, val, undefined, nowIso);
          if (v) entries.push(v);
        }
      }

      if (entries.length > 0) {
        let changedVital = false;
        const notes: string[] = [];
        for (const v of entries) {
          const idx = next.vitals.findIndex((existing) => existing.name === v.name);
          if (idx >= 0) {
            if (next.vitals[idx].value !== v.value || next.vitals[idx].unit !== v.unit) {
              next.vitals[idx] = v;
              changedVital = true;
              notes.push(`${v.name}=${v.value}${v.unit}`);
            }
          } else if (next.vitals.length < 20) {
            next.vitals.push(v);
            changedVital = true;
            notes.push(`${v.name}=${v.value}${v.unit}`);
          }
        }
        if (changedVital) {
          markChanged("vitals", hadPrior, notes.join(", "));
        }
      }
    }
  }

  return {
    snapshot: next,
    provenance,
    diffs,
    lockedConflicts: Array.from(new Set(lockedConflicts)),
    changedFields: Array.from(changedSet),
  };
}

export function snapshotVitalsToFlat(vitals: ClinicalSnapshot["vitals"]): Vitals {
  const flat: Vitals = {};
  for (const v of vitals ?? []) {
    if (v.value === null) continue;
    if (v.name === "bp_systolic") flat.bp_systolic = v.value;
    if (v.name === "bp_diastolic") flat.bp_diastolic = v.value;
    if (v.name === "heart_rate") flat.heart_rate = v.value;
    if (v.name === "respiratory_rate") flat.respiratory_rate = v.value;
    if (v.name === "temperature") {
      flat.temperature = v.unit === "°C" ? Math.round((v.value * 9 / 5 + 32) * 10) / 10 : v.value;
    }
    if (v.name === "spo2") flat.spo2 = v.value;
    if (v.name === "weight") flat.weight = v.value;
    if (v.name === "height") flat.height = v.value;
  }
  return flat;
}

export function snapshotToEmrEntry(
  snapshot: ClinicalSnapshot,
  consultationId: string,
  extras?: Partial<EMREntry>
): Partial<EMREntry> {
  return {
    consultation_id: consultationId,
    chief_complaint: snapshot.chief_complaint ?? "",
    symptoms: snapshot.symptoms ?? [],
    vitals: snapshotVitalsToFlat(snapshot.vitals ?? []),
    physical_examination: snapshot.physical_examination ?? "",
    diagnosis: snapshot.diagnosis ?? [],
    medications: (snapshot.medications ?? []).map((m) => ({
      name: m.name,
      dosage: m.dose ?? "",
      frequency: m.frequency ?? "",
      duration: m.duration ?? "",
      route: m.route ?? "",
      instructions: m.instructions ?? "",
    })),
    lab_tests_ordered: snapshot.lab_tests_ordered ?? [],
    clinical_summary: snapshot.clinical_summary ?? "",
    ...extras,
  };
}
