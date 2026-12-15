import { createHash } from "node:crypto";
import { z } from "zod";
import type { Evidence } from "@/lib/contracts/ai";
import { emptySnapshot, type Medication } from "@/lib/contracts/clinical";
import { emptyContext, validateContext, sameAssertionSubject, type ClinicalAssertion } from "@/lib/clinical/context";
import { validateClinicalSnapshot } from "@/lib/clinical/schema";
import type { ClinicalProposal } from "@/lib/clinical/proposals";
import { normalizeClinicalWording } from "@/lib/clinical/wording";

export { normalizeClinicalWording };

const negative = /\b(?:no|not|denies|denied|without|nahi|nahin)\b|नहीं|नही/iu;
const uncertain = /\b(?:maybe|perhaps|unclear|unintelligible|possibly|might|unsure)\b|शायद|अस्पष्ट|पता नहीं/iu;
const tokens = (s: string): string[] => normalizeClinicalWording(s).match(/\d+(?:\.\d+)?|[\p{L}_]+|%/gu) ?? [];
const stop = new Set(
  "a an the is are was were has have of for and or with reported reports patient says days day today mild हल्का और है हैं को की का से में यह इन्हें पिछले दिनों पर".split(
    " "
  )
);

function supports(claim: string, quote: string) {
  const q = new Set(tokens(quote));
  return tokens(claim).filter((t) => !stop.has(t)).every((t) => q.has(t));
}

function units(s: string) {
  return s
    .split(/(?<=[.!?।])\s+|\r?\n+/u)
    .map((x) => x.trim())
    .filter(Boolean);
}

function sourceClauses(claim: string, quote: string) {
  const concept = tokens(claim).filter((t) => !stop.has(t) && !negative.test(t));
  const clauses = units(quote).flatMap((s) =>
    s.split(/(?:\bbut\b|\bhowever\b|लेकिन|परंतु|(?:है|हैं)\s*[,;]|[,;]\s*(?=no\b|not\b|denies\b|without\b))/iu)
  );
  const numeric = concept.filter((t) => /^\d/.test(t));
  const anchors = numeric.length ? numeric : concept;
  return clauses.filter((c) => anchors.some((t) => tokens(c).includes(t)));
}

export function sourcePolarity(claim: string, quote: string): "present" | "absent" | "uncertain" {
  const selected = sourceClauses(claim, quote);
  if (!selected.length || selected.some((c) => uncertain.test(c))) return "uncertain";
  const signs = new Set(selected.map((c) => (negative.test(c) ? "absent" : "present")));
  return signs.size === 1 ? ([...signs][0] as "present" | "absent") : "uncertain";
}

const FactSchema = z.object({
  k: z.enum(["complaint", "symptom", "medicine", "prescription", "assessment", "measurement", "history", "allergy", "prescribing", "uncertain"]),
  t: z.string().trim().min(1).max(500),
  p: z.enum(["present", "absent", "uncertain"]),
  s: z.array(z.number().int().min(0)).min(1).max(4),
  q: z.string().max(486),
  c: z.array(z.number().int().min(0)).max(4).default([]),
  m: z
    .object({
      n: z.string().trim().min(1),
      d: z.string().nullable().default(null),
      f: z.string().nullable().default(null),
      du: z.string().nullable().default(null),
      r: z.string().nullable().default(null),
      i: z.string().nullable().default(null),
    })
    .nullable()
    .default(null),
  v: z
    .object({
      n: z.string().trim().min(1),
      x: z.number(),
      u: z.string().trim().min(1),
    })
    .nullable()
    .default(null),
});

const FactsPayloadSchema = z.object({
  facts: z.array(FactSchema).max(16),
});

const stable = (s: string) => {
  const h = createHash("sha256").update(s).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

export function normalizeClinicalFacts(
  raw: unknown,
  input: { sources: Evidence[]; baseRevision: number; throughSegmentId: string; draft?: unknown; newSourceIds?: string[] }
) {
  const parsed = FactsPayloadSchema.safeParse(raw);
  if (!parsed.success) throw Error("OUTPUT_SCHEMA");

  const context = emptyContext();
  const operations: ClinicalProposal["operations"] = [];
  const snapshot = structuredClone(input.draft ?? emptySnapshot());
  validateClinicalSnapshot(snapshot);

  const pick = (i: number) => {
    if (!Number.isSafeInteger(i) || i < 0 || i >= input.sources.length) throw Error("INVALID_CITATION");
    return input.sources[i];
  };

  const facts = parsed.data.facts.map((f) => {
    const sources = f.s.map(pick);
    if (input.newSourceIds && !sources.some((s) => input.newSourceIds!.includes(s.segmentId!))) {
      throw Error("UNCHANGED_SOURCE_REPEATED");
    }
    const prior = [
      ...new Map(
        [
          ...f.c.map(pick),
          ...sources.flatMap((s) => (s.correctsSegmentId ? input.sources.filter((p) => p.segmentId === s.correctsSegmentId) : [])),
        ].map((s) => [s.segmentId, s])
      ).values(),
    ];
    if (f.p !== "uncertain" && f.k !== "uncertain") {
      const sourceText = f.q || sources.map((s) => s.text).join(" ");
      if (!supports(f.t, sourceText)) throw Error("UNSUPPORTED_PARAPHRASE");
    }
    if (f.k === "symptom" && (f.p === "present" || f.p === "absent") && f.q) {
      if (sourcePolarity(f.t, f.q) !== f.p) throw Error("POLARITY_CONFLICT");
    }
    return { f, sources, prior };
  });

  const noNew = facts.some(({ f }) => f.k === "prescribing" && f.p === "absent");

  for (const { f, sources, prior } of facts) {
    const ids = sources.map((s) => s.segmentId ?? "").filter(Boolean);
    const corrects = prior.map((s) => s.segmentId ?? "").filter(Boolean);
    const id = stable(f.k + ids.join() + f.t);
    const quoteNote = "Source quote: " + (f.q || sources.map((s) => s.text).join(" ").slice(0, 460));
    const op = (path: ClinicalProposal["operations"][number]["path"], v: unknown) =>
      operations.push({
        op: prior.length ? "update_fact" : "set_fact",
        path,
        value: v,
        evidence_segment_ids: [...new Set([...ids, ...corrects])],
        note: quoteNote,
      });

    let medication: Medication | null = null;
    if (f.k === "medicine" || f.k === "prescription") {
      if (!f.m) throw Error("MEDICATION_SCHEMA");
      if (prior.length && !supports(f.m.n, f.q)) throw Error("AMBIGUOUS_MEDICATION_CORRECTION");
      for (const [key, val] of Object.entries(f.m)) {
        if (
          val !== null &&
          (typeof val !== "string" ||
            !supports(val, key === "d" ? f.q : f.q + " " + prior.map((s) => s.text).join(" ")) ||
            (key === "d" && sourcePolarity(val, f.q) !== "present"))
        ) {
          throw Error("MEDICATION_FIDELITY");
        }
      }
      medication = {
        id,
        name: f.m.n,
        dose: f.m.d,
        frequency: f.m.f,
        duration: f.m.du,
        route: f.m.r,
        instructions: f.m.i,
        unknownFields: (["dose", "frequency", "duration", "route"] as const).filter(
          (k) => ({ dose: f.m!.d, frequency: f.m!.f, duration: f.m!.du, route: f.m!.r })[k] === null
        ),
      };
      validateClinicalSnapshot({ ...emptySnapshot(), medications: [medication] });
      if (f.k === "prescription") {
        if (
          noNew ||
          f.p !== "present" ||
          !sources.every((s) => s.speaker === "clinician") ||
          !/\b(?:prescribe|prescribed|start|take|begin)\b|दवा शुरू|लेने के लिए|लिख रहा/iu.test(f.q) ||
          /\b(?:current medication|currently taking|existing|already taking)\b|पहले से/iu.test(f.q)
        ) {
          throw Error("NEW_PRESCRIPTION_CONTEXT_REQUIRED");
        }
        op("medications", [medication]);
        continue;
      }
    }

    if (f.k === "complaint" && f.p === "present") {
      op("chief_complaint", f.t);
      continue;
    }
    if (f.k === "assessment" && f.p === "present") {
      op("diagnosis", [f.t]);
      continue;
    }
    if (f.k === "measurement" && f.p === "present" && f.v) {
      const vital = { name: f.v.n, value: f.v.x, unit: f.v.u, observedAt: null };
      try {
        validateClinicalSnapshot({ ...emptySnapshot(), vitals: [vital] });
        op("vitals", [vital]);
      } catch {
        // Soft handling: invalid vital unit stays in statements for clinician review rather than failing extraction
      }
    }

    // Enforce polarity check on symptoms so explicit negations never appear as present symptoms
    const inferredPolarity = f.q ? sourcePolarity(f.t, f.q) : f.p;
    const effectivePolarity = f.p === "absent" || inferredPolarity === "absent" ? "absent" : f.p;

    const assertion: ClinicalAssertion = {
      id,
      kind: f.k === "complaint" || f.k === "assessment" ? "uncertain" : f.k,
      text: f.t,
      polarity: effectivePolarity,
      source_ids: ids,
      quote: f.q || sources.map((s) => s.text).join(" ").slice(0, 486),
      corrects_source_ids: corrects,
      medication,
    };
    (f.k === "symptom" ? context.symptoms : f.k === "medicine" ? context.medication_history : context.statements).push(assertion);
  }

  const present = context.symptoms.filter((f) => f.polarity === "present");
  const corrected = context.symptoms.filter((f) => f.corrects_source_ids.length);
  if (present.length || corrected.length) {
    const preserved = snapshot.symptoms.filter(
      (t) => !corrected.some((a) => sameAssertionSubject({ kind: "symptom", text: t, medication: null }, a))
    );
    operations.push({
      op: "set_fact",
      path: "symptoms",
      value: [...new Set([...preserved, ...present.map((f) => f.text)])],
      evidence_segment_ids: [...new Set(context.symptoms.flatMap((f) => [...f.source_ids, ...f.corrects_source_ids]))],
      note: "Explicit source assertions; earlier correction history retained",
    });
  }

  const prescriptions = operations.filter((o) => o.path === "medications");
  if (prescriptions.length) {
    const merged = new Map(snapshot.medications.map((m) => [normalizeClinicalWording(m.name), m]));
    for (const op of prescriptions) {
      for (const m of op.value as Medication[]) {
        const key = normalizeClinicalWording(m.name);
        const old = merged.get(key);
        const next = { ...m, id: old?.id ?? m.id };
        for (const field of ["dose", "frequency", "duration", "route", "instructions"] as const) {
          if (next[field] === null && old) next[field] = old[field];
        }
        next.unknownFields = (["dose", "frequency", "duration", "route"] as const).filter((field) => next[field] === null);
        validateClinicalSnapshot({ ...emptySnapshot(), medications: [next] });
        merged.set(key, next);
      }
    }
    for (let i = operations.length - 1; i >= 0; i--) if (operations[i].path === "medications") operations.splice(i, 1);
    operations.push({
      op: "set_fact",
      path: "medications",
      value: [...merged.values()],
      evidence_segment_ids: [...new Set(prescriptions.flatMap((o) => o.evidence_segment_ids))],
      note: "Explicit new clinician prescriptions; unrelated reviewed prescriptions retained",
    });
  }

  const measurements = operations.filter((o) => o.path === "vitals");
  if (measurements.length) {
    const merged = new Map(snapshot.vitals.map((v) => [v.name + "|" + v.unit, v]));
    for (const op of measurements) {
      for (const v of op.value as typeof snapshot.vitals) merged.set(v.name + "|" + v.unit, v);
    }
    for (let i = operations.length - 1; i >= 0; i--) if (operations[i].path === "vitals") operations.splice(i, 1);
    operations.push({
      op: "set_fact",
      path: "vitals",
      value: [...merged.values()],
      evidence_segment_ids: [...new Set(measurements.flatMap((o) => o.evidence_segment_ids))],
      note: "Source-stated values and units; unrelated reviewed measurements retained",
    });
  }

  validateContext(context);
  return { operations, context };
}
