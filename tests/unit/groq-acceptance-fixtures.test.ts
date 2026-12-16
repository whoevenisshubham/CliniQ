import { describe, expect, it } from "vitest";
import { normalizeClinicalFacts } from "@/lib/server/ai/clinical-meaning";
import type { Evidence } from "@/lib/contracts/ai";

const S1 = "10000000-0000-4000-8000-000000000011";
const S2 = "10000000-0000-4000-8000-000000000012";

function makeInput(sources: Array<{ segmentId: string; text: string }>) {
  return {
    sources: sources.map(
      (s): Evidence => ({
        evidenceId: `seg:${s.segmentId}`,
        sourceType: "transcript",
        versionId: "0",
        segmentId: s.segmentId,
        text: s.text,
      })
    ),
    baseRevision: 0,
    throughSegmentId: sources[sources.length - 1]!.segmentId,
  };
}

describe("M7 Groq clinical acceptance fixtures", () => {
  it("accepts Hinglish + medical terminology with literal source fidelity", () => {
    const res = normalizeClinicalFacts(
      {
        facts: [
          {
            k: "symptom",
            t: "bukhar",
            p: "present",
            s: [0],
            q: "3 din se tez bukhar hai aur body ache hai.",
          },
          {
            k: "measurement",
            t: "temperature 102.2 °F",
            p: "present",
            s: [0],
            q: "temperature 102.2 °F",
            v: { n: "temperature", x: 102.2, u: "°F" },
          },
        ],
      },
      makeInput([
        { segmentId: S1, text: "3 din se tez bukhar hai aur body ache hai. temperature 102.2 °F" },
      ])
    );
    expect(res.operations.some((o) => o.path === "symptoms")).toBe(true);
    expect(res.operations.some((o) => o.path === "vitals")).toBe(true);
  });

  it("preserves negation (Hindi/English) and rejects positive polarity conflict", () => {
    expect(() =>
      normalizeClinicalFacts(
        {
          facts: [
            {
              k: "symptom",
              t: "fever",
              p: "present",
              s: [0],
              q: "बुखार नहीं है। No fever reported.",
            },
          ],
        },
        makeInput([{ segmentId: S1, text: "बुखार नहीं है। No fever reported." }])
      )
    ).toThrow(/POLARITY_CONFLICT/);
  });

  it("rejects ambiguous medication corrections and missing prescription context", () => {
    expect(() =>
      normalizeClinicalFacts(
        {
          facts: [
            {
              k: "prescription",
              t: "Paracetamol 500 mg",
              p: "present",
              s: [0],
              q: "Patient was already taking Paracetamol 500 mg at home.",
              m: { n: "Paracetamol", d: "500 mg", f: null, du: null, r: null, i: null },
            },
          ],
        },
        makeInput([{ segmentId: S1, text: "Patient was already taking Paracetamol 500 mg at home." }])
      )
    ).toThrow(/NEW_PRESCRIPTION_CONTEXT_REQUIRED/);

    expect(() =>
      normalizeClinicalFacts(
        {
          facts: [
            {
              k: "prescription",
              t: "500 mg",
              p: "present",
              s: [1],
              q: "Change the dose to 500 mg.",
              c: [0],
              m: { n: "Amoxicillin", d: "500 mg", f: null, du: null, r: null, i: null },
            },
          ],
        },
        makeInput([
          { segmentId: S1, text: "Take Amoxicillin 250 mg or Azithromycin 500 mg." },
          { segmentId: S2, text: "Change the dose to 500 mg." },
        ])
      )
    ).toThrow(/AMBIGUOUS_MEDICATION_CORRECTION/);
  });

  it("rejects unsupported paraphrases and hallucinated clinical inference", () => {
    expect(() =>
      normalizeClinicalFacts(
        {
          facts: [
            {
              k: "assessment",
              t: "Acute bacterial pneumonia",
              p: "present",
              s: [0],
              q: "Patient has mild dry cough since yesterday.",
            },
          ],
        },
        makeInput([{ segmentId: S1, text: "Patient has mild dry cough since yesterday." }])
      )
    ).toThrow(/UNSUPPORTED_PARAPHRASE/);
  });
});
