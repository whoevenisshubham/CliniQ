"use client";

import React, { useState } from "react";
import { Play, Sparkles, Loader2, ChevronDown, ChevronUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export interface DemoTurn {
  speaker: "doctor" | "patient";
  text: string;
}

export interface DemoClinicalScenario {
  id: string;
  label: string;
  tag: string;
  description: string;
  turns: DemoTurn[];
}

export const DEMO_CLINICAL_SCENARIOS: DemoClinicalScenario[] = [
  {
    id: "dengue-hinglish",
    label: "Dengue Triage (Hinglish)",
    tag: "Fever + Safety",
    description: "Tests Hinglish symptom extraction, vitals, lab ordering & NSAID bleeding caution.",
    turns: [
      { speaker: "patient", text: "Doctor sahab, 3 din se 102.2 F tez bukhar hai aur aankhon ke peeche dard aur body ache bahut zyada hai." },
      { speaker: "doctor", text: "BP is 114/76 mmHg, pulse 98 bpm, temp 102.2 F, SpO2 98 percent. Suspecting Dengue fever." },
      { speaker: "doctor", text: "Order Dengue NS1 Antigen and Complete Blood Count today. Start Paracetamol 650 mg SOS, strictly avoid Ibuprofen or Aspirin, follow up in 2 days." },
    ],
  },
  {
    id: "allergy-swap",
    label: "Penicillin Allergy Guard",
    tag: "Cross-Reactivity",
    description: "Tests live beta-lactam allergy conflict flagging & clinician-reviewed macrolide alternative + reference Jan Aushadhi pricing.",
    turns: [
      { speaker: "patient", text: "Gale mein kharaash aur sookhi khansi hai 4 din se." },
      { speaker: "doctor", text: "Exam shows pharyngeal erythema, SpO2 98%, temp 100.4 F. Acute upper respiratory tract infection." },
      { speaker: "doctor", text: "Wait, chart shows Penicillin allergy — cancel Amoxicillin and prescribe Azithromycin 500 mg once daily for 5 days after food." },
    ],
  },
  {
    id: "diabetes-titration",
    label: "T2DM + Hypertension Follow-up",
    tag: "Vitals + Chronic",
    description: "Tests multi-vital extraction, HbA1c review, Metformin + Telmisartan & bilingual follow-up.",
    turns: [
      { speaker: "patient", text: "Subah thoda chakkar aaya tha lekin dawai roz le raha hoon. Sugar fasting 138 aayi kal." },
      { speaker: "doctor", text: "BP 146/90 mmHg today, weight 74 kg, HbA1c 8.1 percent. Continue Metformin 500 mg twice daily after meals and Telmisartan 40 mg morning." },
      { speaker: "doctor", text: "Order Urine Microalbumin and Lipid Profile. Review back in 2 weeks with morning BP log." },
    ],
  },
  {
    id: "pediatric-dosage",
    label: "Pediatric Fever & Weight Dose",
    tag: "Pediatrics",
    description: "Tests weight capture (18 kg) and pediatric dosing safety + ORS hydration guidance.",
    turns: [
      { speaker: "patient", text: "Bacche ko kal raat se 101 F bukhar aur halka kaan dard hai, wazan 18 kg hai." },
      { speaker: "doctor", text: "Vitals: weight 18 kg, temp 101 F, HR 104 bpm, SpO2 99 percent. Mild right acute otitis media." },
      { speaker: "doctor", text: "Give Paracetamol 250 mg syrup SOS up to 3 times daily, oral hydration, and review in 3 days if fever persists." },
    ],
  },
];

interface DemoCaseSimulatorProps {
  disabled?: boolean;
  onInjectTurn: (text: string, speaker: "doctor" | "patient") => Promise<unknown> | unknown;
}

export function DemoCaseSimulator({ disabled = false, onInjectTurn }: DemoCaseSimulatorProps) {
  const [expanded, setExpanded] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);

  const runScenario = async (scenario: DemoClinicalScenario) => {
    if (disabled || runningId) return;
    setRunningId(scenario.id);
    try {
      for (const turn of scenario.turns) {
        await onInjectTurn(turn.text, turn.speaker);
        await new Promise((r) => setTimeout(r, 350));
      }
    } finally {
      setRunningId(null);
    }
  };

  return (
    <div className="rounded-xl border border-blue-500/25 bg-blue-500/5 px-3.5 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="w-3.5 h-3.5 text-blue-500 dark:text-blue-400 shrink-0" />
          <span className="text-[11px] font-semibold text-[var(--foreground)]">
            Demo Encounter Simulator
          </span>
          <Badge variant="outline" className="text-[9px]">
            Mic-Optional Live Pipeline
          </Badge>
        </div>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-300 hover:underline"
        >
          <span>{expanded ? "Hide Sample Cases" : "Stream a Sample OPD Case"}</span>
          {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        </button>
      </div>

      {expanded && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 mt-3 pt-2.5 border-t border-blue-500/15">
          {DEMO_CLINICAL_SCENARIOS.map((sc) => {
            const isRunning = runningId === sc.id;
            return (
              <div
                key={sc.id}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 flex flex-col justify-between gap-2"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[11px] font-semibold text-[var(--foreground)] truncate">
                      {sc.label}
                    </span>
                    <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-600 dark:text-blue-300 shrink-0">
                      {sc.tag}
                    </span>
                  </div>
                  <p className="text-[10px] leading-relaxed text-[var(--foreground-muted)]">
                    {sc.description}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={disabled || Boolean(runningId)}
                  onClick={() => void runScenario(sc)}
                  className={cn(
                    "w-full inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-[11px] font-medium transition-colors",
                    disabled || runningId
                      ? "bg-[var(--background-secondary)] text-[var(--foreground-subtle)] cursor-not-allowed"
                      : "bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-[var(--primary-foreground)]"
                  )}
                >
                  {isRunning ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin" /> Streaming turns...
                    </>
                  ) : (
                    <>
                      <Play className="w-3 h-3" /> Stream {sc.turns.length} Turns
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
