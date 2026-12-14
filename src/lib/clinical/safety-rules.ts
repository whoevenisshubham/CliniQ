import type { ClinicalSnapshot } from "@/lib/contracts/clinical";
import { checkSafetyConsistencies } from "@/lib/safety-guard";
import type { SafetyAlert } from "@/lib/types";

interface ClassRule {
  classLabel: string;
  allergyTokens: string[];
  medicationTokens: string[];
  severity: "critical" | "high";
  detail: string;
}

const ALLERGY_CLASS_RULES: ClassRule[] = [
  {
    classLabel: "Penicillin / Beta-lactam",
    allergyTokens: ["penicillin", "amoxicillin", "ampicillin", "beta-lactam", "augmentin", "piperacillin"],
    medicationTokens: ["penicillin", "amoxicillin", "ampicillin", "augmentin", "amoxiclav", "piperacillin", "tazobactam"],
    severity: "critical",
    detail: "Beta-lactam allergy risk: contraindicated or high-risk cross-reactivity.",
  },
  {
    classLabel: "Cephalosporin",
    allergyTokens: ["cephalosporin", "cefixime", "ceftriaxone", "cefpodoxime", "cephalexin", "cefuroxime"],
    medicationTokens: ["cefixime", "ceftriaxone", "cefpodoxime", "cephalexin", "cefuroxime", "cefotaxime"],
    severity: "critical",
    detail: "Direct cephalosporin allergy match.",
  },
  {
    classLabel: "Sulfa / Sulfonamide",
    allergyTokens: ["sulfa", "sulfonamide", "sulfamethoxazole", "cotrimoxazole", "bactrim", "septran"],
    medicationTokens: ["sulfamethoxazole", "cotrimoxazole", "bactrim", "septran", "sulfasalazine", "furosemide", "celecoxib"],
    severity: "critical",
    detail: "Sulfonamide allergy or cross-sensitivity risk.",
  },
  {
    classLabel: "Aspirin / NSAID",
    allergyTokens: ["aspirin", "nsaid", "ibuprofen", "diclofenac", "naproxen", "aceclofenac", "ketorolac"],
    medicationTokens: ["aspirin", "ecosprin", "ibuprofen", "brufen", "diclofenac", "voveran", "naproxen", "aceclofenac", "combiflam", "ketorolac"],
    severity: "critical",
    detail: "NSAID hypersensitivity: risk of bronchospasm, urticaria, or anaphylaxis.",
  },
  {
    classLabel: "Opioid / Codeine",
    allergyTokens: ["codeine", "morphine", "tramadol", "opioid"],
    medicationTokens: ["codeine", "morphine", "tramadol", "oxycodone", "fentanyl"],
    severity: "high",
    detail: "Reported opioid hypersensitivity or severe intolerance.",
  },
];

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9\s/-]+/g, " ").trim();
}

export function evaluateConsultationSafety(params: {
  snapshot: ClinicalSnapshot;
  patientAllergies: string[];
  consultationId: string;
  patientWeightKg?: number | null;
}): SafetyAlert[] {
  const medNames = (params.snapshot.medications ?? []).map((m) => m.name).filter(Boolean);
  const weightFromVitals =
    params.snapshot.vitals?.find((v) => v.name === "weight" && typeof v.value === "number")?.value ?? null;
  const effectiveWeight = params.patientWeightKg ?? weightFromVitals;

  // Base DDI (15 pairs) + allergy checks from existing safety-guard
  const baseAlerts = checkSafetyConsistencies({
    prescribedMeds: medNames,
    patientAllergies: params.patientAllergies,
    consultationId: params.consultationId,
  });

  // Add MediFlow-style class cross-reactivity checks
  const classAlerts: SafetyAlert[] = [];
  for (const allergy of params.patientAllergies) {
    const aNorm = norm(allergy);
    if (!aNorm) continue;
    for (const rule of ALLERGY_CLASS_RULES) {
      const allergyMatchesClass = rule.allergyTokens.some((tok) => aNorm.includes(tok));
      if (!allergyMatchesClass) continue;
      for (const medName of medNames) {
        const mNorm = norm(medName);
        if (!rule.medicationTokens.some((tok) => mNorm.includes(tok))) continue;
        const alreadyCovered = baseAlerts.some(
          (a) =>
            a.alert_type === "allergy" &&
            a.drug_a?.toLowerCase() === medName.toLowerCase()
        );
        if (alreadyCovered) continue;
        classAlerts.push({
          id: `class-allergy-${aNorm}-${mNorm}`,
          consultation_id: params.consultationId,
          alert_type: "allergy",
          severity: rule.severity,
          title: `${rule.classLabel} allergy risk: ${medName}`,
          description: `Patient has recorded "${allergy}" allergy (${rule.classLabel}). ${rule.detail}`,
          drug_a: medName,
          drug_b: allergy,
          mechanism: rule.detail,
          alternatives: [`Select alternative non-${rule.classLabel} agent`],
          acknowledged: false,
          created_at: new Date().toISOString(),
        });
      }
    }
  }

  // Pediatric / weight-based high-dose check (e.g., paracetamol > 15mg/kg single dose when weight < 35kg)
  const dosageAlerts: SafetyAlert[] = [];
  if (effectiveWeight && effectiveWeight > 0 && effectiveWeight < 35) {
    for (const med of params.snapshot.medications ?? []) {
      const mNorm = norm(med.name);
      const doseMatch = (med.dose ?? "").match(/(\d+(?:\.\d+)?)\s*mg\b/i);
      if (!doseMatch) continue;
      const mg = Number(doseMatch[1]);
      if (mNorm.includes("paracetamol") && mg > effectiveWeight * 15) {
        dosageAlerts.push({
          id: `dose-pediatric-${mNorm}`,
          consultation_id: params.consultationId,
          alert_type: "dosage",
          severity: "high",
          title: `Pediatric dosage review: ${med.name} (${mg} mg)`,
          description: `Recorded weight is ${effectiveWeight} kg; max recommended paracetamol single dose is ~${Math.round(effectiveWeight * 15)} mg (15 mg/kg).`,
          drug_a: med.name,
          mechanism: "Weight-adjusted pediatric dosing threshold exceeded",
          alternatives: [`Verify mg/kg dose for ${effectiveWeight} kg patient`],
          acknowledged: false,
          created_at: new Date().toISOString(),
        });
      }
    }
  }

  // Deduplicate by alert_type + drug_a + drug_b
  const seen = new Set<string>();
  const combined: SafetyAlert[] = [];
  for (const alert of [...baseAlerts, ...classAlerts, ...dosageAlerts]) {
    const key = `${alert.alert_type}|${alert.drug_a ?? ""}|${alert.drug_b ?? ""}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    combined.push(alert);
  }
  return combined;
}
