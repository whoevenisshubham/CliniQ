"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import Link from "next/link";
import {
  Clock, AlertTriangle, CheckCircle2, ChevronDown, ChevronUp,
  HeartPulse, Pill, Stethoscope, FlaskConical, Brain,
  FileText, Save, Send, Loader2, Info, MapPin, X, Mic, ShieldCheck, Sparkles, Plus,
  Lock, Unlock, Link2, GitBranch, Calendar, History
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { LiveTranscriptPanel } from "./LiveTranscriptPanel";
import { DrugCostPanel } from "./DrugCostPanel";
import { LiveBillingPanel } from "./LiveBillingPanel";
import { AuditTrailPanel } from "./AuditTrailPanel";
import { ConsentRecorder } from "./ConsentRecorder";
import { PatientSummaryPanel, type PatientSummaryData, type VernacularLang } from "./PatientSummaryPanel";
import { ICD10Search } from "./ICD10Search";
import { AgentPipelineStrip, type AgentStepState } from "@/components/consultation/AgentPipelineStrip";
import { ClinicalRadar } from "@/components/consultation/ClinicalRadar";
import { RevisionDiffDrawer } from "@/components/consultation/RevisionDiffDrawer";
import { DemoCaseSimulator } from "@/components/consultation/DemoCaseSimulator";
import { PrescriptionStudioModal } from "@/components/consultation/PrescriptionStudioModal";
import { RuralModeIndicator } from "@/components/shared/RuralModeIndicator";
import { useScribeStream } from "@/hooks/useScribeStream";
import { useConsultationStore } from "@/store/consultationStore";
import { useOfflineSync } from "@/hooks/useOfflineSync";
import { buildAuditEntry, buildConsultationSummaryPayload, GENESIS_HASH } from "@/lib/audit-chain";
import {
  snapshotToEmrEntry,
  type FieldProvenanceEntry,
  type RevisionDiffEntry,
} from "@/lib/clinical/merge";
import type { ClinicalSnapshot } from "@/lib/contracts/clinical";
import { cn } from "@/lib/utils";
import { generateMedicalReport } from "@/lib/report-generator";
import type { SafetyAlert, Differential, TranscriptSegment, EMREntry, IcdCode } from "@/lib/types";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatDurationStr(ms: number): string {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

interface EncounterSummaryItem {
  id: string;
  status: string;
  patient_id: string;
  started_at: string;
  chief_complaint?: string | null;
  patients?: { id: string; name: string; allergies?: string[] } | null;
}

// ─── Gap Toast Stack ──────────────────────────────────────────────────────────

interface GapToast {
  id: string;
  message: string;
}

function GapToastStack({
  toasts,
  onDismiss,
}: {
  toasts: GapToast[];
  onDismiss: (id: string) => void;
}) {
  return (
    <div className="fixed bottom-6 right-6 z-40 flex flex-col gap-2 max-w-xs pointer-events-none">
      <AnimatePresence>
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, x: 40, scale: 0.92 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: 40, scale: 0.92 }}
            transition={{ type: "spring", stiffness: 380, damping: 28 }}
            className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl bg-[var(--surface-elevated)] border border-amber-500/30 shadow-lg pointer-events-auto"
          >
            <Info className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
            <p className="text-xs text-amber-300 flex-1 leading-snug">{toast.message}</p>
            <button
              onClick={() => onDismiss(toast.id)}
              className="text-[var(--foreground-subtle)] hover:text-[var(--foreground)] transition-colors shrink-0"
            >
              <X className="w-3 h-3" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

// ─── Epi Season Badge ─────────────────────────────────────────────────────────

function EpiSeasonBadge({
  season,
  location,
  alertNote,
}: {
  season: string;
  location: string;
  alertNote: string;
}) {
  const [showTooltip, setShowTooltip] = useState(false);

  const seasonColors: Record<string, string> = {
    monsoon: "bg-blue-500/15 border-blue-500/30 text-blue-300",
    post_monsoon: "bg-cyan-500/15 border-cyan-500/30 text-cyan-300",
    winter: "bg-indigo-500/15 border-indigo-500/30 text-indigo-300",
    summer: "bg-orange-500/15 border-orange-500/30 text-orange-300",
    pre_monsoon: "bg-yellow-500/15 border-yellow-500/30 text-yellow-300",
  };

  const colorClass = seasonColors[season] ?? "bg-[var(--surface)] border-[var(--border)] text-[var(--foreground-muted)]";

  return (
    <div className="relative">
      <button
        onClick={() => setShowTooltip((v) => !v)}
        className={cn(
          "flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[10px] font-medium transition-colors",
          colorClass
        )}
      >
        <MapPin className="w-3 h-3 shrink-0" />
        <span className="capitalize">{location}</span>
        <span className="opacity-60">·</span>
        <span className="capitalize">{season.replace("_", "-")}</span>
      </button>

      <AnimatePresence>
        {showTooltip && (
          <motion.div
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            className="absolute right-0 top-full mt-2 w-72 p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] shadow-xl z-50"
          >
            <p className="text-[10px] uppercase tracking-wider text-[var(--foreground-subtle)] font-semibold mb-1">
              Epidemiological Context
            </p>
            <p className="text-xs text-[var(--foreground)] leading-relaxed">{alertNote}</p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ─── Provenance & Lock Helper Badges ──────────────────────────────────────────

function ProvenanceBadges({
  field,
  provenance,
  onUnlock,
  onHighlightSegments,
}: {
  field: string;
  provenance?: FieldProvenanceEntry;
  onUnlock?: (field: string) => void;
  onHighlightSegments?: (segmentIds: string[]) => void;
}) {
  if (!provenance) return null;
  return (
    <div className="flex items-center gap-1 mr-1.5" onClick={(e) => e.stopPropagation()}>
      {provenance.lockedByClinician ? (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[9px] font-medium text-amber-300">
          <Lock className="w-2.5 h-2.5" />
          Locked
          {onUnlock && (
            <button
              type="button"
              onClick={() => onUnlock(field)}
              title={`Unlock ${field} so AI can update it`}
              className="ml-0.5 hover:text-white transition-colors"
            >
              <Unlock className="w-2.5 h-2.5" />
            </button>
          )}
        </span>
      ) : provenance.badge === "added" ? (
        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[9px] font-medium text-emerald-300">
          + Added
        </span>
      ) : provenance.badge === "updated" ? (
        <span className="px-1.5 py-0.5 rounded bg-blue-500/15 border border-blue-500/30 text-[9px] font-medium text-blue-300">
          ~ Updated
        </span>
      ) : null}

      {provenance.segmentIds && provenance.segmentIds.length > 0 && onHighlightSegments && (
        <button
          type="button"
          onClick={() => onHighlightSegments(provenance.segmentIds)}
          title="Highlight source transcript utterances"
          className="p-0.5 rounded hover:bg-blue-500/20 text-blue-400 transition-colors"
        >
          <Link2 className="w-3 h-3" />
        </button>
      )}
    </div>
  );
}

// ─── EMR Live Panel ───────────────────────────────────────────────────────────

function EMRLivePanel({
  provenance,
  highlightedEmrFields,
  onClinicianFieldEdit,
  onUnlockField,
  onHighlightSegments,
  followUpDueAt,
  followUpEvidence,
  onFollowUpChange,
}: {
  provenance: Record<string, FieldProvenanceEntry>;
  highlightedEmrFields: string[];
  onClinicianFieldEdit: (field: string, patch: Partial<EMREntry>) => void;
  onUnlockField: (field: string) => void;
  onHighlightSegments: (segmentIds: string[]) => void;
  followUpDueAt: string | null;
  followUpEvidence: string | null;
  onFollowUpChange: (iso: string | null) => void;
}) {
  const { emr_entry, is_extracting } = useConsultationStore();
  const [expanded, setExpanded] = useState({
    vitals: true, symptoms: true, diagnosis: true, medications: true, labs: false,
  });

  const [editingVital, setEditingVital] = useState<string | null>(null);
  const [editingSymptom, setEditingSymptom] = useState<number | null>(null);
  const [editingDiagnosis, setEditingDiagnosis] = useState<number | null>(null);
  const [editingMed, setEditingMed] = useState<number | null>(null);
  const [editingLab, setEditingLab] = useState<number | null>(null);
  const [editValue, setEditValue] = useState("");
  const [addingTo, setAddingTo] = useState<"symptoms" | "diagnosis" | "medications" | "labs" | null>(null);
  const [addValue, setAddValue] = useState("");
  const [addMedFields, setAddMedFields] = useState({ name: "", dosage: "", frequency: "", duration: "" });
  const editRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    editRef.current?.focus();
  }, [editingVital, editingSymptom, editingDiagnosis, editingMed, editingLab, addingTo]);

  const toggle = (key: keyof typeof expanded) =>
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));

  // ─── Vitals edit helpers ────────────────────────────────────────
  const vitalKeyMap: Record<string, string> = {
    BP: "bp",
    HR: "heart_rate",
    "SpO₂": "spo2",
    Temp: "temperature",
    Weight: "weight",
    Height: "height",
  };

  const handleVitalSave = (label: string, val: string) => {
    const v = { ...(emr_entry.vitals ?? {}) };
    if (label === "BP") {
      const parts = val.split("/");
      (v as Record<string, unknown>).bp_systolic = parseInt(parts[0]) || undefined;
      (v as Record<string, unknown>).bp_diastolic = parseInt(parts[1]) || undefined;
    } else {
      const key = vitalKeyMap[label];
      if (key) (v as Record<string, unknown>)[key] = parseFloat(val) || undefined;
    }
    onClinicianFieldEdit("vitals", { vitals: v as typeof emr_entry.vitals });
    setEditingVital(null);
  };

  // ─── Symptoms helpers ──────────────────────────────────────────
  const handleSymptomEdit = (idx: number, val: string) => {
    const syms = [...(emr_entry.symptoms ?? [])];
    syms[idx] = val;
    onClinicianFieldEdit("symptoms", { symptoms: syms });
    setEditingSymptom(null);
  };
  const handleSymptomDelete = (idx: number) => {
    const syms = [...(emr_entry.symptoms ?? [])];
    syms.splice(idx, 1);
    onClinicianFieldEdit("symptoms", { symptoms: syms });
  };
  const handleSymptomAdd = () => {
    if (!addValue.trim()) return;
    onClinicianFieldEdit("symptoms", { symptoms: [...(emr_entry.symptoms ?? []), addValue.trim()] });
    setAddValue("");
    setAddingTo(null);
  };

  // ─── Diagnosis & ICD helpers ───────────────────────────────────
  const handleDiagnosisEdit = (idx: number, val: string) => {
    const codes = [...(emr_entry.icd_codes ?? [])];
    codes[idx] = { ...codes[idx], description: val };
    onClinicianFieldEdit("diagnosis", {
      icd_codes: codes,
      diagnosis: codes.map((c) => c.description).filter(Boolean),
    });
    setEditingDiagnosis(null);
  };
  const handleDiagnosisDelete = (idx: number) => {
    const codes = [...(emr_entry.icd_codes ?? [])];
    codes.splice(idx, 1);
    onClinicianFieldEdit("diagnosis", {
      icd_codes: codes,
      diagnosis: codes.map((c) => c.description).filter(Boolean),
    });
  };
  const handleDiagnosisAdd = () => {
    if (!addValue.trim()) return;
    const nextCodes = [
      ...(emr_entry.icd_codes ?? []),
      { code: "—", description: addValue.trim(), confidence: 1.0 },
    ];
    onClinicianFieldEdit("diagnosis", {
      icd_codes: nextCodes,
      diagnosis: [...(emr_entry.diagnosis ?? []), addValue.trim()],
    });
    setAddValue("");
    setAddingTo(null);
  };
  const handleAddIcdCode = (icd: IcdCode) => {
    const existingCodes = emr_entry.icd_codes ?? [];
    if (existingCodes.some((c) => c.code === icd.code)) return;
    const nextCodes = [...existingCodes, icd];
    const existingDiags = emr_entry.diagnosis ?? [];
    const nextDiags = existingDiags.includes(icd.description)
      ? existingDiags
      : [...existingDiags, icd.description];
    onClinicianFieldEdit("diagnosis", { icd_codes: nextCodes, diagnosis: nextDiags });
  };
  const handleRemoveIcdCode = (code: string) => {
    const nextCodes = (emr_entry.icd_codes ?? []).filter((c) => c.code !== code);
    onClinicianFieldEdit("diagnosis", { icd_codes: nextCodes });
  };

  // ─── Medication helpers ────────────────────────────────────────
  const handleMedEdit = (idx: number, val: string) => {
    const meds = [...(emr_entry.medications ?? [])];
    meds[idx] = { ...meds[idx], name: val };
    onClinicianFieldEdit("medications", { medications: meds });
    setEditingMed(null);
  };
  const handleMedDelete = (idx: number) => {
    const meds = [...(emr_entry.medications ?? [])];
    meds.splice(idx, 1);
    onClinicianFieldEdit("medications", { medications: meds });
  };
  const handleMedAdd = () => {
    if (!addMedFields.name.trim()) return;
    onClinicianFieldEdit("medications", {
      medications: [
        ...(emr_entry.medications ?? []),
        {
          name: addMedFields.name.trim(),
          dosage: addMedFields.dosage || "As prescribed",
          frequency: addMedFields.frequency || "OD",
          duration: addMedFields.duration || "5 days",
          route: "Oral",
        },
      ],
    });
    setAddMedFields({ name: "", dosage: "", frequency: "", duration: "" });
    setAddingTo(null);
  };

  // ─── Lab test helpers ──────────────────────────────────────────
  const handleLabEdit = (idx: number, val: string) => {
    const labs = [...(emr_entry.lab_tests_ordered ?? [])];
    labs[idx] = val;
    onClinicianFieldEdit("lab_tests_ordered", { lab_tests_ordered: labs });
    setEditingLab(null);
  };
  const handleLabDelete = (idx: number) => {
    const labs = [...(emr_entry.lab_tests_ordered ?? [])];
    labs.splice(idx, 1);
    onClinicianFieldEdit("lab_tests_ordered", { lab_tests_ordered: labs });
  };
  const handleLabAdd = () => {
    if (!addValue.trim()) return;
    onClinicianFieldEdit("lab_tests_ordered", {
      lab_tests_ordered: [...(emr_entry.lab_tests_ordered ?? []), addValue.trim()],
    });
    setAddValue("");
    setAddingTo(null);
  };

  const followUpDateValue = followUpDueAt ? followUpDueAt.slice(0, 10) : "";

  return (
    <div className="space-y-2">
      {is_extracting && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-blue-500/10 border border-blue-500/20">
          <Loader2 className="w-3.5 h-3.5 text-blue-400 animate-spin" />
          <span className="text-xs text-blue-400">3-Agent Clinical Scribe running...</span>
        </div>
      )}

      {/* Chief Complaint bar */}
      <Card
        className={cn(
          "border-[var(--border)] px-4 py-2.5",
          highlightedEmrFields.includes("chief_complaint") && "ring-1 ring-blue-500/60 bg-blue-500/5"
        )}
      >
        <div className="flex items-center justify-between gap-2 mb-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
            Chief Complaint
          </span>
          <ProvenanceBadges
            field="chief_complaint"
            provenance={provenance["chief_complaint"]}
            onUnlock={onUnlockField}
            onHighlightSegments={onHighlightSegments}
          />
        </div>
        <input
          value={emr_entry.chief_complaint ?? ""}
          onChange={(e) => onClinicianFieldEdit("chief_complaint", { chief_complaint: e.target.value })}
          placeholder="Click to record primary complaint..."
          className="w-full text-xs bg-transparent outline-none text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)]"
        />
      </Card>

      {/* Vitals */}
      <EMRSection
        title="Vitals"
        icon={<HeartPulse className="w-3.5 h-3.5 text-red-400" />}
        expanded={expanded.vitals}
        onToggle={() => toggle("vitals")}
        highlighted={highlightedEmrFields.includes("vitals")}
        rightMeta={
          <ProvenanceBadges
            field="vitals"
            provenance={provenance["vitals"]}
            onUnlock={onUnlockField}
            onHighlightSegments={onHighlightSegments}
          />
        }
      >
        <div className="grid grid-cols-3 gap-2">
          {[
            {
              label: "BP",
              value: emr_entry.vitals?.bp_systolic
                ? `${emr_entry.vitals.bp_systolic}/${emr_entry.vitals.bp_diastolic ?? ""}`
                : "—",
              unit: "mmHg",
            },
            { label: "HR", value: emr_entry.vitals?.heart_rate?.toString() ?? "—", unit: "bpm" },
            { label: "SpO₂", value: emr_entry.vitals?.spo2?.toString() ?? "—", unit: "%" },
            { label: "Temp", value: emr_entry.vitals?.temperature?.toString() ?? "—", unit: "°F" },
            { label: "Weight", value: emr_entry.vitals?.weight?.toString() ?? "—", unit: "kg" },
            { label: "Height", value: emr_entry.vitals?.height?.toString() ?? "—", unit: "cm" },
          ].map((vital) => (
            <div
              key={vital.label}
              className="text-center p-2 rounded-lg bg-[var(--background)] border border-[var(--border-subtle)] cursor-pointer hover:border-blue-500/40 transition-colors group"
              onClick={() => {
                if (editingVital !== vital.label) {
                  setEditingVital(vital.label);
                  setEditValue(vital.value === "—" ? "" : vital.value);
                }
              }}
            >
              <p className="text-[9px] text-[var(--foreground-subtle)] uppercase tracking-wider">
                {vital.label}
              </p>
              {editingVital === vital.label ? (
                <input
                  ref={editRef}
                  className="w-full text-sm font-bold text-center bg-transparent border-b border-blue-500 outline-none text-[var(--foreground)] mt-0.5"
                  value={editValue}
                  onChange={(e) => setEditValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleVitalSave(vital.label, editValue);
                    if (e.key === "Escape") setEditingVital(null);
                  }}
                  onBlur={() => handleVitalSave(vital.label, editValue)}
                  placeholder={vital.label === "BP" ? "120/80" : "0"}
                />
              ) : (
                <p
                  className={cn(
                    "text-sm font-bold mt-0.5",
                    vital.value !== "—"
                      ? "text-[var(--foreground)]"
                      : "text-[var(--foreground-subtle)]"
                  )}
                >
                  {vital.value}
                </p>
              )}
              <p className="text-[9px] text-[var(--foreground-subtle)]">{vital.unit}</p>
            </div>
          ))}
        </div>
      </EMRSection>

      {/* Symptoms */}
      <EMRSection
        title={`Symptoms ${emr_entry.symptoms?.length ? `(${emr_entry.symptoms.length})` : ""}`}
        icon={<Stethoscope className="w-3.5 h-3.5 text-blue-400" />}
        expanded={expanded.symptoms}
        onToggle={() => toggle("symptoms")}
        onAdd={() => {
          setAddingTo("symptoms");
          setAddValue("");
        }}
        highlighted={highlightedEmrFields.includes("symptoms")}
        rightMeta={
          <ProvenanceBadges
            field="symptoms"
            provenance={provenance["symptoms"]}
            onUnlock={onUnlockField}
            onHighlightSegments={onHighlightSegments}
          />
        }
      >
        <div className="flex flex-wrap gap-1.5 min-h-8">
          {emr_entry.symptoms && emr_entry.symptoms.length > 0 ? (
            emr_entry.symptoms.map((s, i) => (
              <motion.span
                key={`${s}-${i}`}
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ delay: i * 0.04 }}
                className="relative group"
              >
                {editingSymptom === i ? (
                  <input
                    ref={editRef}
                    className="text-xs px-2 py-0.5 rounded-full bg-[var(--surface)] border border-blue-500 outline-none text-[var(--foreground)] w-32"
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleSymptomEdit(i, editValue);
                      if (e.key === "Escape") setEditingSymptom(null);
                    }}
                    onBlur={() => handleSymptomEdit(i, editValue)}
                  />
                ) : (
                  <>
                    <Badge
                      variant="secondary"
                      className="text-xs cursor-pointer hover:bg-blue-500/20 transition-colors pr-5"
                      onClick={() => {
                        setEditingSymptom(i);
                        setEditValue(s);
                      }}
                    >
                      {s}
                    </Badge>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSymptomDelete(i);
                      }}
                      className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-red-500 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <X className="w-2 h-2" />
                    </button>
                  </>
                )}
              </motion.span>
            ))
          ) : (
            <p className="text-xs text-[var(--foreground-subtle)] italic">Listening for symptoms...</p>
          )}
          {addingTo === "symptoms" && (
            <input
              ref={editRef}
              className="text-xs px-2 py-0.5 rounded-full bg-[var(--surface)] border border-green-500 outline-none text-[var(--foreground)] w-36"
              value={addValue}
              onChange={(e) => setAddValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleSymptomAdd();
                if (e.key === "Escape") setAddingTo(null);
              }}
              onBlur={() => {
                if (addValue.trim()) handleSymptomAdd();
                else setAddingTo(null);
              }}
              placeholder="Add symptom..."
            />
          )}
        </div>
      </EMRSection>

      {/* Diagnosis & ICD-10 Search */}
      <EMRSection
        title={`Diagnosis ${emr_entry.icd_codes?.length ? `(${emr_entry.icd_codes.length} ICD)` : ""}`}
        icon={<Brain className="w-3.5 h-3.5 text-purple-400" />}
        expanded={expanded.diagnosis}
        onToggle={() => toggle("diagnosis")}
        onAdd={() => {
          setAddingTo("diagnosis");
          setAddValue("");
        }}
        highlighted={highlightedEmrFields.includes("diagnosis")}
        rightMeta={
          <ProvenanceBadges
            field="diagnosis"
            provenance={provenance["diagnosis"]}
            onUnlock={onUnlockField}
            onHighlightSegments={onHighlightSegments}
          />
        }
      >
        <div className="space-y-2.5 min-h-6">
          <ICD10Search
            selectedCodes={emr_entry.icd_codes ?? []}
            onAdd={handleAddIcdCode}
            onRemove={handleRemoveIcdCode}
          />

          {emr_entry.diagnosis && emr_entry.diagnosis.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {emr_entry.diagnosis.map((diag, i) => (
                <Badge key={`${diag}-${i}`} variant="outline" className="text-[11px]">
                  {diag}
                </Badge>
              ))}
            </div>
          )}

          {emr_entry.icd_codes && emr_entry.icd_codes.length > 0 ? (
            emr_entry.icd_codes.map((code, i) => (
              <motion.div
                key={`${code.code}-${i}`}
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                className="flex items-center gap-2 group"
              >
                <Badge variant="default" className="font-mono text-[10px] shrink-0">
                  {code.code}
                </Badge>
                {editingDiagnosis === i ? (
                  <input
                    ref={editRef}
                    className="flex-1 text-xs bg-transparent border-b border-blue-500 outline-none text-[var(--foreground)]"
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleDiagnosisEdit(i, editValue);
                      if (e.key === "Escape") setEditingDiagnosis(null);
                    }}
                    onBlur={() => handleDiagnosisEdit(i, editValue)}
                  />
                ) : (
                  <span
                    className="text-xs text-[var(--foreground-muted)] truncate cursor-pointer hover:text-[var(--foreground)] transition-colors"
                    onClick={() => {
                      setEditingDiagnosis(i);
                      setEditValue(code.description);
                    }}
                  >
                    {code.description}
                  </span>
                )}
                <span className="text-[10px] text-[var(--foreground-subtle)] shrink-0">
                  {Math.round(code.confidence * 100)}%
                </span>
                <button
                  onClick={() => handleDiagnosisDelete(i)}
                  className="w-3.5 h-3.5 rounded-full bg-red-500/80 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                >
                  <X className="w-2 h-2" />
                </button>
              </motion.div>
            ))
          ) : (
            <p className="text-xs text-[var(--foreground-subtle)] italic">
              Search ICD-10 above or await AI extraction...
            </p>
          )}
          {addingTo === "diagnosis" && (
            <div className="flex items-center gap-2">
              <Badge variant="default" className="font-mono text-[10px] shrink-0">
                —
              </Badge>
              <input
                ref={editRef}
                className="flex-1 text-xs bg-transparent border-b border-green-500 outline-none text-[var(--foreground)]"
                value={addValue}
                onChange={(e) => setAddValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleDiagnosisAdd();
                  if (e.key === "Escape") setAddingTo(null);
                }}
                onBlur={() => {
                  if (addValue.trim()) handleDiagnosisAdd();
                  else setAddingTo(null);
                }}
                placeholder="Add diagnosis..."
              />
            </div>
          )}
        </div>
      </EMRSection>

      {/* Medications */}
      <EMRSection
        title={`Medications ${emr_entry.medications?.length ? `(${emr_entry.medications.length})` : ""}`}
        icon={<Pill className="w-3.5 h-3.5 text-green-400" />}
        expanded={expanded.medications}
        onToggle={() => toggle("medications")}
        onAdd={() => {
          setAddingTo("medications");
          setAddMedFields({ name: "", dosage: "", frequency: "", duration: "" });
        }}
        highlighted={highlightedEmrFields.includes("medications")}
        rightMeta={
          <ProvenanceBadges
            field="medications"
            provenance={provenance["medications"]}
            onUnlock={onUnlockField}
            onHighlightSegments={onHighlightSegments}
          />
        }
      >
        <div className="space-y-2 min-h-6">
          {emr_entry.medications && emr_entry.medications.length > 0 ? (
            emr_entry.medications.map((med, i) => (
              <motion.div
                key={`${med.name}-${i}`}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex items-start gap-2 p-2 rounded-lg bg-[var(--background)] border border-[var(--border-subtle)] group relative"
              >
                <div className="w-6 h-6 flex items-center justify-center rounded-md bg-green-500/10 shrink-0">
                  <Pill className="w-3 h-3 text-green-400" />
                </div>
                <div className="flex-1 min-w-0">
                  {editingMed === i ? (
                    <input
                      ref={editRef}
                      className="w-full text-xs font-medium bg-transparent border-b border-blue-500 outline-none text-[var(--foreground)]"
                      value={editValue}
                      onChange={(e) => setEditValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleMedEdit(i, editValue);
                        if (e.key === "Escape") setEditingMed(null);
                      }}
                      onBlur={() => handleMedEdit(i, editValue)}
                    />
                  ) : (
                    <p
                      className="text-xs font-medium text-[var(--foreground)] cursor-pointer hover:text-blue-400 transition-colors"
                      onClick={() => {
                        setEditingMed(i);
                        setEditValue(med.name);
                      }}
                    >
                      {med.name}
                    </p>
                  )}
                  <p className="text-[10px] text-[var(--foreground-muted)]">
                    {med.dosage || "Dose pending"} · {med.frequency || "Freq pending"} ·{" "}
                    {med.duration || "Duration pending"}
                  </p>
                </div>
                <button
                  onClick={() => handleMedDelete(i)}
                  className="absolute top-1 right-1 w-4 h-4 rounded-full bg-red-500/80 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </motion.div>
            ))
          ) : (
            <p className="text-xs text-[var(--foreground-subtle)] italic">
              Listening for medications...
            </p>
          )}
          {addingTo === "medications" && (
            <div className="p-2 rounded-lg bg-[var(--background)] border border-green-500/40 space-y-1.5">
              <input
                className="w-full text-xs bg-transparent border-b border-green-500/50 outline-none text-[var(--foreground)] pb-1"
                value={addMedFields.name}
                onChange={(e) => setAddMedFields((p) => ({ ...p, name: e.target.value }))}
                placeholder="Medication name..."
                autoFocus
              />
              <div className="grid grid-cols-3 gap-1.5">
                <input
                  className="text-[10px] bg-transparent border-b border-[var(--border)] outline-none text-[var(--foreground-muted)] pb-0.5"
                  value={addMedFields.dosage}
                  onChange={(e) => setAddMedFields((p) => ({ ...p, dosage: e.target.value }))}
                  placeholder="Dose"
                />
                <input
                  className="text-[10px] bg-transparent border-b border-[var(--border)] outline-none text-[var(--foreground-muted)] pb-0.5"
                  value={addMedFields.frequency}
                  onChange={(e) => setAddMedFields((p) => ({ ...p, frequency: e.target.value }))}
                  placeholder="Frequency"
                />
                <input
                  className="text-[10px] bg-transparent border-b border-[var(--border)] outline-none text-[var(--foreground-muted)] pb-0.5"
                  value={addMedFields.duration}
                  onChange={(e) => setAddMedFields((p) => ({ ...p, duration: e.target.value }))}
                  placeholder="Duration"
                />
              </div>
              <div className="flex justify-end gap-1.5 pt-1">
                <button
                  onClick={() => setAddingTo(null)}
                  className="text-[10px] px-2 py-0.5 text-[var(--foreground-subtle)] hover:text-[var(--foreground)]"
                >
                  Cancel
                </button>
                <button
                  onClick={handleMedAdd}
                  className="text-[10px] px-2 py-0.5 rounded bg-green-500/20 text-green-400 hover:bg-green-500/30"
                >
                  Add
                </button>
              </div>
            </div>
          )}
        </div>
      </EMRSection>

      {/* Lab tests */}
      <EMRSection
        title={`Lab Tests ${emr_entry.lab_tests_ordered?.length ? `(${emr_entry.lab_tests_ordered.length})` : ""}`}
        icon={<FlaskConical className="w-3.5 h-3.5 text-cyan-400" />}
        expanded={expanded.labs}
        onToggle={() => toggle("labs")}
        onAdd={() => {
          setAddingTo("labs");
          setAddValue("");
        }}
        highlighted={highlightedEmrFields.includes("lab_tests_ordered")}
        rightMeta={
          <ProvenanceBadges
            field="lab_tests_ordered"
            provenance={provenance["lab_tests_ordered"]}
            onUnlock={onUnlockField}
            onHighlightSegments={onHighlightSegments}
          />
        }
      >
        <div className="flex flex-wrap gap-1.5">
          {emr_entry.lab_tests_ordered && emr_entry.lab_tests_ordered.length > 0 ? (
            emr_entry.lab_tests_ordered.map((test, i) => (
              <span key={`${test}-${i}`} className="relative group">
                {editingLab === i ? (
                  <input
                    ref={editRef}
                    className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--surface)] border border-blue-500 outline-none text-[var(--foreground)] w-28"
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleLabEdit(i, editValue);
                      if (e.key === "Escape") setEditingLab(null);
                    }}
                    onBlur={() => handleLabEdit(i, editValue)}
                  />
                ) : (
                  <>
                    <Badge
                      variant="outline"
                      className="text-[10px] cursor-pointer hover:border-blue-500/50 transition-colors pr-5"
                      onClick={() => {
                        setEditingLab(i);
                        setEditValue(test);
                      }}
                    >
                      {test}
                    </Badge>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleLabDelete(i);
                      }}
                      className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-red-500 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <X className="w-2 h-2" />
                    </button>
                  </>
                )}
              </span>
            ))
          ) : (
            <p className="text-xs text-[var(--foreground-subtle)] italic">No tests ordered yet</p>
          )}
          {addingTo === "labs" && (
            <input
              ref={editRef}
              className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--surface)] border border-green-500 outline-none text-[var(--foreground)] w-28"
              value={addValue}
              onChange={(e) => setAddValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleLabAdd();
                if (e.key === "Escape") setAddingTo(null);
              }}
              onBlur={() => {
                if (addValue.trim()) handleLabAdd();
                else setAddingTo(null);
              }}
              placeholder="Add test..."
            />
          )}
        </div>
      </EMRSection>

      {/* Follow-up scheduler chip */}
      <Card className="border-[var(--border)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Calendar className="w-3.5 h-3.5 text-emerald-400" />
          <div>
            <p className="text-xs font-medium text-[var(--foreground)]">Follow-up Due</p>
            {followUpEvidence && (
              <p className="text-[10px] text-[var(--foreground-subtle)] truncate max-w-[260px]">
                Inferred: &ldquo;{followUpEvidence}&rdquo;
              </p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={followUpDateValue}
            onChange={(e) => {
              const val = e.target.value;
              onFollowUpChange(val ? new Date(`${val}T09:00:00`).toISOString() : null);
            }}
            className="text-xs rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-[var(--foreground)]"
          />
          <ProvenanceBadges
            field="follow_up_due_at"
            provenance={provenance["follow_up_due_at"]}
            onUnlock={onUnlockField}
          />
        </div>
      </Card>
    </div>
  );
}

// ─── EMR Section wrapper ──────────────────────────────────────────────────────

function EMRSection({
  title,
  icon,
  expanded,
  onToggle,
  onAdd,
  highlighted = false,
  rightMeta,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  expanded: boolean;
  onToggle: () => void;
  onAdd?: () => void;
  highlighted?: boolean;
  rightMeta?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card
      className={cn(
        "border-[var(--border)] overflow-hidden transition-all",
        highlighted && "ring-1 ring-blue-500/60 border-blue-500/50"
      )}
    >
      <div className="flex items-center">
        <button
          type="button"
          onClick={onToggle}
          className="flex-1 flex items-center gap-2 px-4 py-2.5 hover:bg-[var(--surface-elevated)] transition-colors min-w-0"
        >
          {icon}
          <span className="text-xs font-semibold text-[var(--foreground)] flex-1 text-left truncate">
            {title}
          </span>
          {expanded ? (
            <ChevronUp className="w-3.5 h-3.5 text-[var(--foreground-subtle)] shrink-0" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-[var(--foreground-subtle)] shrink-0" />
          )}
        </button>
        {rightMeta && (
          <div className="flex items-center gap-1 pr-2 shrink-0">
            {rightMeta}
          </div>
        )}
        {onAdd && (
          <button
            type="button"
            onClick={onAdd}
            className="px-2.5 py-2.5 hover:bg-green-500/10 transition-colors border-l border-[var(--border)] shrink-0"
            title="Add new item"
          >
            <Plus className="w-3.5 h-3.5 text-green-400" />
          </button>
        )}
      </div>
      <AnimatePresence>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            <CardContent className="px-4 pb-3 pt-0">{children}</CardContent>
          </motion.div>
        )}
      </AnimatePresence>
    </Card>
  );
}

// ─── Safety Alert sidebar ─────────────────────────────────────────────────────

function SafetyAlertSidebar({
  alerts,
  onAcknowledge,
}: {
  alerts: SafetyAlert[];
  onAcknowledge: (id: string, reason?: string) => void;
}) {
  const criticalAlerts = alerts.filter(
    (a) => !a.acknowledged && (a.severity === "critical" || a.severity === "high")
  );
  const otherAlerts = alerts.filter(
    (a) => !a.acknowledged && a.severity !== "critical" && a.severity !== "high"
  );
  const acknowledged = alerts.filter((a) => a.acknowledged);

  if (alerts.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-32 gap-2">
        <CheckCircle2 className="w-8 h-8 text-green-500/40" />
        <p className="text-xs text-[var(--foreground-subtle)]">No active safety alerts</p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <AnimatePresence>
        {criticalAlerts.map((alert) => (
          <motion.div
            key={alert.id}
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 16 }}
            className={cn(
              "p-3 rounded-lg border",
              alert.severity === "critical"
                ? "bg-red-500/10 border-red-500/30"
                : "bg-orange-500/10 border-orange-500/30"
            )}
          >
            <div className="flex items-start gap-2">
              <AlertTriangle
                className={cn(
                  "w-4 h-4 shrink-0 mt-0.5",
                  alert.severity === "critical"
                    ? "text-red-400 animate-pulse"
                    : "text-orange-400"
                )}
              />
              <div className="flex-1">
                <p
                  className={cn(
                    "text-xs font-semibold",
                    alert.severity === "critical" ? "text-red-300" : "text-orange-300"
                  )}
                >
                  {alert.title}
                </p>
                <p className="text-[10px] text-[var(--foreground-muted)] mt-0.5">
                  {alert.description}
                </p>
                {alert.drug_a && alert.drug_b && (
                  <div className="flex items-center gap-1 mt-1">
                    <Badge variant="destructive" className="text-[9px]">
                      {alert.drug_a}
                    </Badge>
                    <span className="text-[9px] text-[var(--foreground-subtle)]">+</span>
                    <Badge variant="destructive" className="text-[9px]">
                      {alert.drug_b}
                    </Badge>
                  </div>
                )}
              </div>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onAcknowledge(alert.id, "Clinician reviewed and verified context")}
              className="w-full mt-2 text-[10px] h-6 border-[var(--border)]"
            >
              Acknowledge
            </Button>
          </motion.div>
        ))}

        {otherAlerts.map((alert) => (
          <motion.div
            key={alert.id}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="p-2.5 rounded-lg border border-amber-500/20 bg-amber-500/5"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <p className="text-xs text-[var(--foreground-muted)] flex-1 truncate">
                {alert.title}
              </p>
              <button
                onClick={() => onAcknowledge(alert.id, "Reviewed")}
                className="text-[9px] text-amber-400 hover:text-amber-300 shrink-0"
              >
                OK
              </button>
            </div>
          </motion.div>
        ))}
      </AnimatePresence>

      {acknowledged.length > 0 && (
        <p className="text-[10px] text-[var(--foreground-subtle)] text-center pt-1">
          {acknowledged.length} alert(s) acknowledged
        </p>
      )}
    </div>
  );
}

// ─── Differential diagnosis panel ────────────────────────────────────────────

function DifferentialPanel({
  differentials,
  epiInfo,
}: {
  differentials: Differential[];
  epiInfo: { season: string; location: string; alert_note: string } | null;
}) {
  if (!differentials || differentials.length === 0) {
    return (
      <div className="flex items-center justify-center h-20">
        <p className="text-xs text-[var(--foreground-subtle)] italic">
          Differentials will appear after extraction
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {epiInfo && (
        <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-500/8 border border-blue-500/15 mb-3">
          <MapPin className="w-3 h-3 text-blue-400 shrink-0" />
          <p className="text-[10px] text-blue-300">
            <span className="font-semibold capitalize">{epiInfo.season.replace("_", "-")}</span>{" "}
            weighted · {epiInfo.location}
          </p>
        </div>
      )}
      {differentials.map((d: Differential, i: number) => (
        <motion.div
          key={i}
          initial={{ opacity: 0, x: 8 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ delay: i * 0.08 }}
          className="space-y-1"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--foreground)] truncate">
              {d.condition}
            </span>
            <span
              className={cn(
                "text-xs font-bold",
                d.probability >= 70
                  ? "text-green-400"
                  : d.probability >= 40
                  ? "text-yellow-400"
                  : "text-[var(--foreground-subtle)]"
              )}
            >
              {d.probability}%
            </span>
          </div>
          <Progress
            value={d.probability}
            className="h-1.5"
            indicatorClassName={
              d.probability >= 70
                ? "bg-green-500"
                : d.probability >= 40
                ? "bg-yellow-500"
                : "bg-slate-500"
            }
          />
          <p className="text-[10px] text-[var(--foreground-subtle)]">{d.reasoning}</p>
        </motion.div>
      ))}
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

interface ActiveConsultationClientProps {
  consultationId?: string;
  patientName?: string;
  doctorName?: string;
}

export function ActiveConsultationClient({
  consultationId: initialConsultationId,
  patientName: initialPatientName,
  doctorName = "Treating Physician",
}: ActiveConsultationClientProps) {
  const [encounters, setEncounters] = useState<EncounterSummaryItem[]>([]);
  const [activeConsultationId, setActiveConsultationId] = useState<string>(
    initialConsultationId && initialConsultationId !== "new" ? initialConsultationId : ""
  );
  const [patientName, setPatientName] = useState<string>(initialPatientName || "Patient");
  const [patientAllergies, setPatientAllergies] = useState<string[]>([]);
  const [hydratedSegments, setHydratedSegments] = useState<TranscriptSegment[]>([]);
  const [isHydrating, setIsHydrating] = useState<boolean>(true);
  const [actionError, setActionError] = useState<string | null>(null);

  // M2 State: 3-agent pipeline, provenance, diffs, radar, highlight, vernacular, follow-up
  const [scribeStage, setScribeStage] = useState<AgentStepState>({ status: "idle" });
  const [safetyStage, setSafetyStage] = useState<AgentStepState>({ status: "idle" });
  const [translatorStage, setTranslatorStage] = useState<AgentStepState>({ status: "idle" });
  const [provenance, setProvenance] = useState<Record<string, FieldProvenanceEntry>>({});
  const [diffLog, setDiffLog] = useState<RevisionDiffEntry[]>([]);
  const [gapPrompts, setGapPrompts] = useState<string[]>([]);
  const [highlightedSegmentIds, setHighlightedSegmentIds] = useState<string[]>([]);
  const [highlightedEmrFields, setHighlightedEmrFields] = useState<string[]>([]);
  const [vernacularSummary, setVernacularSummary] = useState<PatientSummaryData | null>(null);
  const [targetLang, setTargetLang] = useState<VernacularLang>("hi");
  const [followUpDueAt, setFollowUpDueAt] = useState<string | null>(null);
  const [followUpEvidence, setFollowUpEvidence] = useState<string | null>(null);
  const [draftRevision, setDraftRevision] = useState<number>(0);
  const [diffDrawerOpen, setDiffDrawerOpen] = useState<boolean>(false);
  const [studioOpen, setStudioOpen] = useState<boolean>(false);
  const [mobileZone, setMobileZone] = useState<"transcript" | "emr" | "copilot">("emr");

  const [isSaving, setIsSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saved">("idle");
  const [isApproving, setIsApproving] = useState(false);
  const [isFinalized, setIsFinalized] = useState(false);
  const [approvedHash, setApprovedHash] = useState<string | null>(null);
  const [approvedVersionId, setApprovedVersionId] = useState<string | null>(null);
  const [gapToasts, setGapToasts] = useState<Array<{ id: string; message: string }>>([]);
  const [epiInfo, setEpiInfo] = useState<{ season: string; location: string; alert_note: string } | null>(null);

  const shownGapIds = useRef<Set<string>>(new Set());
  const {
    safety_alerts,
    differentials,
    emr_entry,
    audit_entries,
    acknowledgeAlert,
    setIsExtracting,
    addAuditEntry,
  } = useConsultationStore();

  // Discover active consultations if none explicitly specified
  useEffect(() => {
    let active = true;
    async function loadEncounters() {
      try {
        const res = await fetch("/api/consultations?status=active");
        if (!res.ok) return;
        const json = (await res.json()) as { consultations?: EncounterSummaryItem[] };
        const list = json.consultations ?? [];
        if (!active) return;
        setEncounters(list);
        if (!activeConsultationId && list.length > 0) {
          setActiveConsultationId(list[0].id);
          if (list[0].patients?.name) setPatientName(list[0].patients.name);
        }
      } finally {
        if (active && !activeConsultationId) setIsHydrating(false);
      }
    }
    void loadEncounters();
    return () => {
      active = false;
    };
  }, [activeConsultationId]);

  // Hydrate full clinical context for activeConsultationId
  useEffect(() => {
    if (!activeConsultationId) return;
    let cancelled = false;
    setIsHydrating(true);
    setActionError(null);

    async function hydrate() {
      try {
        const res = await fetch(`/api/clinical/${encodeURIComponent(activeConsultationId)}`);
        if (!res.ok) {
          setIsHydrating(false);
          return;
        }
        const json = (await res.json()) as {
          data?: {
            visit?: { status?: string; revision?: number };
            approved?: Array<{ id: string; version_no?: number; verification_hash?: string | null }>;
            draft?: {
              snapshot?: ClinicalSnapshot;
              icd_codes?: IcdCode[];
              field_provenance?: Record<string, FieldProvenanceEntry>;
              gap_prompts?: string[];
              revision_diff_log?: RevisionDiffEntry[];
              vernacular_summary?: PatientSummaryData | null;
              follow_up_due_at?: string | null;
              revision?: number;
            };
            segments?: Array<{
              id: string;
              text: string;
              speaker?: string;
              language?: string;
              start_ms?: number | null;
            }>;
            patient?: { name?: string; allergies?: string[] } | null;
          };
        };

        const d = json.data;
        if (!d || cancelled) return;

        if (d.patient?.name) setPatientName(d.patient.name);
        setPatientAllergies(d.patient?.allergies ?? []);
        setIsFinalized(d.visit?.status === "completed");
        const latestApproved = Array.isArray(d.approved) && d.approved.length > 0
          ? d.approved[d.approved.length - 1]
          : null;
        setApprovedHash(latestApproved?.verification_hash ?? null);
        setApprovedVersionId(latestApproved?.id ?? null);

        const segs: TranscriptSegment[] = (d.segments ?? []).map((s, idx) => ({
          id: s.id,
          text: s.text,
          is_final: true,
          timestamp: typeof s.start_ms === "number" ? s.start_ms : idx * 3000,
          language: s.language ?? "en",
          speaker:
            s.speaker === "clinician" || s.speaker === "doctor"
              ? "doctor"
              : s.speaker === "patient"
              ? "patient"
              : "unknown",
        }));
        setHydratedSegments(segs);

        if (d.draft?.snapshot) {
          const mapped = snapshotToEmrEntry(d.draft.snapshot, activeConsultationId, {
            icd_codes: d.draft.icd_codes ?? [],
            gap_prompts: d.draft.gap_prompts ?? [],
          });
          useConsultationStore.getState().updateEMR(mapped);
        }

        setProvenance(d.draft?.field_provenance ?? {});
        setDiffLog(d.draft?.revision_diff_log ?? []);
        setGapPrompts(d.draft?.gap_prompts ?? []);
        setVernacularSummary(d.draft?.vernacular_summary ?? null);
        setFollowUpDueAt(d.draft?.follow_up_due_at ?? null);
        setDraftRevision(d.draft?.revision ?? 0);
      } finally {
        if (!cancelled) setIsHydrating(false);
      }
    }
    void hydrate();

    return () => {
      cancelled = true;
    };
  }, [activeConsultationId]);

  // Trigger 3-Agent SSE Pipeline
  const runThreeAgentStream = useCallback(
    async (segments: TranscriptSegment[], fullTranscript: string) => {
      if (!activeConsultationId || !fullTranscript.trim()) return;
      setIsExtracting(true);
      setActionError(null);
      setScribeStage({ status: "running", detail: "Listening..." });
      setSafetyStage({ status: "idle" });
      setTranslatorStage({ status: "idle" });

      try {
        const res = await fetch(
          `/api/consultations/${encodeURIComponent(activeConsultationId)}/agents/stream`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              transcriptWindow: fullTranscript,
              latestSegmentIds: segments.slice(-6).map((s) => s.id),
              targetLanguage: targetLang,
              trigger: "auto",
            }),
          }
        );

        if (!res.ok || !res.body) {
          setScribeStage({ status: "error", detail: `HTTP ${res.status}` });
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";

          for (const frame of frames) {
            const lines = frame.split("\n");
            let eventName = "message";
            let dataLine = "";
            for (const line of lines) {
              if (line.startsWith("event:")) eventName = line.slice(6).trim();
              else if (line.startsWith("data:")) dataLine += line.slice(5).trim();
            }
            if (!dataLine) continue;

            try {
              const payload = JSON.parse(dataLine) as Record<string, unknown>;
              if (eventName === "agent_status") {
                const agent = String(payload.agent ?? "");
                const nextState: AgentStepState = {
                  status: (payload.status as AgentStepState["status"]) ?? "idle",
                  detail: typeof payload.detail === "string" ? payload.detail : undefined,
                };
                if (agent === "scribe") setScribeStage(nextState);
                if (agent === "safety") setSafetyStage(nextState);
                if (agent === "translator") setTranslatorStage(nextState);
              } else if (eventName === "scribe_delta") {
                const snap = payload.snapshot as ClinicalSnapshot | undefined;
                if (snap) {
                  const currentIcds = useConsultationStore.getState().emr_entry.icd_codes ?? [];
                  const mapped = snapshotToEmrEntry(snap, activeConsultationId, {
                    icd_codes: currentIcds,
                  });
                  useConsultationStore.getState().updateEMR(mapped);
                }
                if (payload.provenance) {
                  setProvenance(payload.provenance as Record<string, FieldProvenanceEntry>);
                }
                if (Array.isArray(payload.revisionDiffLog)) {
                  setDiffLog(payload.revisionDiffLog as RevisionDiffEntry[]);
                }
                if (Array.isArray(payload.gapPrompts)) {
                  const prompts = payload.gapPrompts as string[];
                  setGapPrompts(prompts);
                  const fresh = prompts.filter((msg) => {
                    const key = msg.slice(0, 60);
                    if (shownGapIds.current.has(key)) return false;
                    shownGapIds.current.add(key);
                    return true;
                  });
                  if (fresh.length > 0) {
                    setGapToasts((prev) => [
                      ...prev,
                      ...fresh.map((message, i) => ({
                        id: `gap-${Date.now()}-${i}`,
                        message,
                      })),
                    ]);
                  }
                }
                if (typeof payload.followUpDueAt === "string") {
                  setFollowUpDueAt(payload.followUpDueAt);
                }
                if (typeof payload.followUpEvidence === "string") {
                  setFollowUpEvidence(payload.followUpEvidence);
                }
                if (typeof payload.revision === "number") {
                  setDraftRevision(payload.revision);
                }
              } else if (eventName === "safety_result") {
                const nextAlerts = (payload.alerts as SafetyAlert[]) ?? [];
                const store = useConsultationStore.getState();
                const acked = new Map(
                  store.safety_alerts.filter((a) => a.acknowledged).map((a) => [a.id, a])
                );
                store.clearAlerts();
                nextAlerts.forEach((a) => {
                  const prevAck = acked.get(a.id);
                  store.addSafetyAlert(
                    prevAck
                      ? { ...a, acknowledged: true, override_reason: prevAck.override_reason }
                      : a
                  );
                });
              } else if (eventName === "translator_result") {
                if (payload.vernacularSummary) {
                  setVernacularSummary(payload.vernacularSummary as PatientSummaryData);
                }
              }
            } catch {
              // Ignore malformed SSE frame
            }
          }
        }
      } catch (err) {
        setScribeStage({
          status: "error",
          detail: err instanceof Error ? err.message : "SSE failure",
        });
      } finally {
        setIsExtracting(false);
      }
    },
    [activeConsultationId, setIsExtracting, targetLang]
  );

  // Dual-mode STT Hook
  const {
    is_recording: isRecording,
    isConnecting,
    mode: sttMode,
    full_transcript: transcript,
    interim_text: interimText,
    detected_language: detectedLanguage,
    word_count: wordCount,
    duration_ms: durationMs,
    segments,
    error,
    startRecording,
    stopRecording,
    reset: resetTranscript,
    addManualSegment,
    triggerExtractionNow,
  } = useScribeStream({
    consultationId: activeConsultationId,
    initialSegments: hydratedSegments,
    onExtractReady: runThreeAgentStream,
  });

  // Auto-dismiss gap toasts after 8s
  useEffect(() => {
    if (gapToasts.length === 0) return;
    const timers = gapToasts.map((t) =>
      setTimeout(() => {
        setGapToasts((prev) => prev.filter((g) => g.id !== t.id));
      }, 8000)
    );
    return () => timers.forEach(clearTimeout);
  }, [gapToasts]);

  // Listen for Cmd+K ClinicalCommandPalette insertions
  useEffect(() => {
    const onCommand = (e: Event) => {
      const detail = (e as CustomEvent<{ type?: string; icd?: IcdCode; drug?: { molecule: string } }>).detail;
      if (!detail) return;
      const store = useConsultationStore.getState();
      if (detail.type === "add_icd" && detail.icd) {
        const cur = store.emr_entry.icd_codes ?? [];
        if (!cur.some((c) => c.code === detail.icd!.code)) {
          const nextCodes = [...cur, detail.icd];
          const nextDiags = [...(store.emr_entry.diagnosis ?? []), detail.icd.description];
          store.updateEMR({ icd_codes: nextCodes, diagnosis: nextDiags });
        }
      } else if (detail.type === "add_ja_med" && detail.drug) {
        const curMeds = store.emr_entry.medications ?? [];
        if (!curMeds.some((m) => m.name.toLowerCase().includes(detail.drug!.molecule.toLowerCase()))) {
          store.updateEMR({
            medications: [
              ...curMeds,
              {
                name: detail.drug.molecule,
                dosage: "As prescribed",
                frequency: "OD",
                duration: "14 days",
                route: "Oral",
              },
            ],
          });
        }
      }
    };
    window.addEventListener("cliniq:command-action", onCommand);
    return () => window.removeEventListener("cliniq:command-action", onCommand);
  }, []);

  // Offline / Rural mode sync
  const { isOnline, isSyncing, stats: offlineStats, syncNow, lastSyncAt } = useOfflineSync({
    consultationId: activeConsultationId || "new",
    patientName,
    transcript,
    durationMs,
    autoSave: false,
    autoSync: false,
  });

  // Bidirectional highlighting: Transcript segment -> highlight EMR fields
  const handleSelectTranscriptSegment = useCallback(
    (segmentId: string) => {
      setHighlightedSegmentIds([segmentId]);
      const matchingFields = Object.entries(provenance)
        .filter(([, meta]) => meta?.segmentIds?.includes(segmentId))
        .map(([field]) => field);
      setHighlightedEmrFields(matchingFields);
    },
    [provenance]
  );

  // Clinician edits lock field locally + schedule/persist
  const persistEmrDraft = useCallback(
    async (
      nextPatch: Partial<EMREntry>,
      lockedField?: string,
      unlockedFields?: string[],
      nextFollowUp?: string | null
    ) => {
      if (!activeConsultationId) return;
      const merged = { ...useConsultationStore.getState().emr_entry, ...nextPatch };
      const res = await fetch(
        `/api/consultations/${encodeURIComponent(activeConsultationId)}/emr`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chief_complaint: merged.chief_complaint ?? "",
            physical_examination: merged.physical_examination ?? "",
            symptoms: merged.symptoms ?? [],
            diagnosis: merged.diagnosis ?? [],
            icd_codes: merged.icd_codes ?? [],
            medications: merged.medications ?? [],
            lab_tests_ordered: merged.lab_tests_ordered ?? [],
            vitals: merged.vitals ?? {},
            clinical_summary: merged.clinical_summary ?? "",
            gap_prompts: gapPrompts,
            vernacular_summary: vernacularSummary,
            follow_up_due_at: nextFollowUp !== undefined ? nextFollowUp : followUpDueAt,
            locked_fields: lockedField ? [lockedField] : undefined,
            unlocked_fields: unlockedFields,
          }),
        }
      );
      if (res.ok) {
        const json = (await res.json()) as {
          emr?: { revision?: number; field_provenance?: Record<string, FieldProvenanceEntry> };
          draft?: { revision?: number; field_provenance?: Record<string, FieldProvenanceEntry> };
        };
        const nextRev = json.emr?.revision ?? json.draft?.revision;
        const nextProv = json.emr?.field_provenance ?? json.draft?.field_provenance;
        if (typeof nextRev === "number") setDraftRevision(nextRev);
        if (nextProv) setProvenance(nextProv);
      }
    },
    [activeConsultationId, followUpDueAt, gapPrompts, vernacularSummary]
  );

  const handleClinicianFieldEdit = useCallback(
    (field: string, patch: Partial<EMREntry>) => {
      useConsultationStore.getState().updateEMR(patch);
      setProvenance((prev) => ({
        ...prev,
        [field]: {
          segmentIds: prev[field]?.segmentIds ?? [],
          updatedAt: new Date().toISOString(),
          source: "clinician",
          lockedByClinician: true,
          badge: "locked",
        },
      }));
      void persistEmrDraft(patch, field);
    },
    [persistEmrDraft]
  );

  const handleUnlockField = useCallback(
    (field: string) => {
      setProvenance((prev) => {
        const cur = prev[field];
        if (!cur) return prev;
        return {
          ...prev,
          [field]: { ...cur, lockedByClinician: false, badge: "updated" },
        };
      });
      void persistEmrDraft({}, undefined, [field]);
    },
    [persistEmrDraft]
  );

  const handleSave = async () => {
    if (!activeConsultationId) return;
    setIsSaving(true);
    setActionError(null);
    try {
      await persistEmrDraft(emr_entry);
      setSaveStatus("saved");
      setTimeout(() => setSaveStatus("idle"), 3000);
    } catch {
      setActionError("Failed to save clinical draft.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleFinalize = async () => {
    if (!activeConsultationId) return;
    setIsApproving(true);
    setActionError(null);

    try {
      // Save latest clinician draft first
      await persistEmrDraft(emr_entry);

      // Save billing draft if non-empty
      const { billing_draft } = useConsultationStore.getState();
      if (billing_draft && (billing_draft.total ?? 0) > 0) {
        await fetch(`/api/consultations/${encodeURIComponent(activeConsultationId)}/billing`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(billing_draft),
        }).catch(() => {});
      }

      const overrideWarnings = safety_alerts
        .filter((a) => a.acknowledged)
        .map((a) => ({
          alertId: a.id,
          reason: a.override_reason || "Clinician reviewed safety alert and authorized",
        }));

      const res = await fetch(
        `/api/clinical/${encodeURIComponent(activeConsultationId)}/approve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            expectedRevision: draftRevision,
            icdCodes: emr_entry.icd_codes ?? [],
            followUpDueAt,
            vernacularSummary,
            overrideWarnings,
          }),
        }
      );

      const json = (await res.json()) as {
        error?: { message?: string };
        data?: { auditHash?: string; emrVersionId?: string; verificationHash?: string };
      };
      if (!res.ok) {
        setActionError(json.error?.message || `Approval failed (HTTP ${res.status})`);
        setIsApproving(false);
        return;
      }

      if (json.data?.verificationHash || json.data?.auditHash) {
        setApprovedHash(json.data.verificationHash ?? json.data.auditHash ?? null);
      }
      if (json.data?.emrVersionId) {
        setApprovedVersionId(json.data.emrVersionId);
      }

      const prevHash =
        audit_entries.length > 0 ? audit_entries[audit_entries.length - 1].hash : GENESIS_HASH;
      const entry = await buildAuditEntry({
        consultationId: activeConsultationId,
        eventType: "CONSULTATION_ENDED",
        actorId: "clinician",
        actorRole: "doctor",
        payload: buildConsultationSummaryPayload({
          consultationId: activeConsultationId,
          patientName,
          diagnosis: emr_entry.icd_codes?.map((c) => c.description) ?? emr_entry.diagnosis ?? [],
          medications: emr_entry.medications ?? [],
          icdCodes: emr_entry.icd_codes ?? [],
          durationMs,
        }),
        previousHash: prevHash,
      }).catch(() => null);

      if (entry) addAuditEntry(entry);

      stopRecording();
      setIsFinalized(true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to approve consultation.");
    } finally {
      setIsApproving(false);
    }
  };

  const unacknowledgedCritical = useMemo(
    () =>
      safety_alerts.filter(
        (a) => !a.acknowledged && (a.severity === "critical" || a.severity === "high")
      ).length,
    [safety_alerts]
  );

  // Empty active-consultation selector view if no encounter exists yet
  if (!isHydrating && !activeConsultationId) {
    return (
      <div className="flex flex-col items-center justify-center h-[70vh] px-6 text-center space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center">
          <Stethoscope className="w-7 h-7 text-blue-400" />
        </div>
        <div className="max-w-md space-y-1.5">
          <h2 className="text-base font-semibold text-[var(--foreground)]">
            No Active Consultation Selected
          </h2>
          <p className="text-xs text-[var(--foreground-muted)]">
            Call a patient from your doctor queue or start an encounter from Patients to launch the
            3-Agent Live Consultation Engine.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link
            href="/doctor"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--primary)] px-3 py-1.5 text-xs font-medium text-[var(--primary-foreground)] hover:bg-[var(--primary-hover)] transition-colors"
          >
            Go to Doctor Queue
          </Link>
          <Link
            href="/consultations?view=history"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--foreground)] hover:bg-[var(--surface-elevated)] transition-colors"
          >
            <History className="w-3.5 h-3.5" />
            Reviewed History
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      <GapToastStack
        toasts={gapToasts}
        onDismiss={(id) => setGapToasts((prev) => prev.filter((t) => t.id !== id))}
      />

      <RevisionDiffDrawer
        open={diffDrawerOpen}
        onClose={() => setDiffDrawerOpen(false)}
        diffs={diffLog}
        provenance={provenance}
        onHighlightSegments={(ids) => setHighlightedSegmentIds(ids)}
        onUnlockField={handleUnlockField}
      />

      <PrescriptionStudioModal
        open={studioOpen}
        onClose={() => setStudioOpen(false)}
        emrVersionId={approvedVersionId}
        verificationHash={approvedHash}
        patientName={patientName}
        vernacularHeadline={vernacularSummary?.headline ?? null}
        vernacularText={vernacularSummary?.bullets?.join(". ") ?? null}
        onFallbackReport={() => {
          const { billing_draft, safety_alerts: alerts } = useConsultationStore.getState();
          generateMedicalReport({
            patientName,
            consultationId: activeConsultationId,
            doctorName,
            durationMs,
            chiefComplaint: emr_entry.chief_complaint,
            symptoms: emr_entry.symptoms,
            vitals: emr_entry.vitals as Record<string, string | number> | undefined,
            physicalExamination: emr_entry.physical_examination,
            diagnosis: emr_entry.diagnosis,
            icdCodes: emr_entry.icd_codes,
            medications: emr_entry.medications,
            labTestsOrdered: emr_entry.lab_tests_ordered,
            clinicalSummary: emr_entry.clinical_summary,
            patientSummary: vernacularSummary?.headline ?? emr_entry.patient_summary,
            safetyAlerts: alerts.map((a) => ({
              title: a.title,
              severity: a.severity,
              acknowledged: a.acknowledged,
            })),
            billing: billing_draft as
              | { items: { description: string; fee: number }[]; subtotal: number; gst: number; total: number }
              | undefined,
          });
        }}
      />

      {/* ─── Top bar ────────────────────────────────────────────── */}
      <div className="surface-glass flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3 border-b border-[var(--border)] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center justify-center w-9 h-9 rounded-xl bg-[var(--primary-soft)] border border-[var(--primary)]/20 shrink-0">
            <Stethoscope className="w-4 h-4 text-[var(--primary)]" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-sm font-bold tracking-tight text-[var(--foreground)] truncate">{patientName}</h1>
              {patientAllergies.length > 0 && (
                <Badge variant="destructive" className="text-[10px]">
                  Allergies: {patientAllergies.join(", ")}
                </Badge>
              )}
              {encounters.length > 1 && (
                <select
                  value={activeConsultationId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setActiveConsultationId(nextId);
                    const found = encounters.find((item) => item.id === nextId);
                    if (found?.patients?.name) setPatientName(found.patients.name);
                  }}
                  aria-label="Switch active encounter"
                  className="text-[11px] rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[var(--foreground-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/30"
                >
                  {encounters.map((enc) => (
                    <option key={enc.id} value={enc.id}>
                      {enc.patients?.name || enc.id.slice(0, 8)}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <p className="text-[11px] text-[var(--foreground-subtle)] flex items-center gap-1.5 mt-0.5">
              <span>Live Encounter</span>
              <span>·</span>
              <span className={cn("font-semibold", isRecording ? "text-[var(--critical)]" : isFinalized ? "text-[var(--safe)]" : "text-[var(--primary)]")}>
                {isRecording ? "Recording" : isFinalized ? "Sealed" : "Ready"}
              </span>
              {isRecording && (
                <span className="ml-1 text-[var(--critical)] font-mono tabular-clinical">{formatDurationStr(durationMs)}</span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {epiInfo && (
            <EpiSeasonBadge
              season={epiInfo.season}
              location={epiInfo.location}
              alertNote={epiInfo.alert_note}
            />
          )}

          <RuralModeIndicator
            isOnline={isOnline}
            isSyncing={isSyncing}
            pendingCount={offlineStats.pending}
            lastSyncAt={lastSyncAt}
            onSyncNow={syncNow}
            variant="pill"
          />

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setDiffDrawerOpen(true)}
            className="gap-1.5"
          >
            <GitBranch className="w-3.5 h-3.5 text-blue-400" />
            Diffs ({diffLog.length})
          </Button>

          <Link
            href="/consultations?view=history"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 h-8 text-xs font-medium text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-elevated)] transition-colors"
          >
            <History className="w-3.5 h-3.5" />
            History
          </Link>

          {unacknowledgedCritical > 0 && (
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/15 border border-red-500/30">
              <AlertTriangle className="w-3.5 h-3.5 text-red-400 animate-pulse" />
              <span className="text-xs text-red-400 font-medium">
                {unacknowledgedCritical} Critical Alert{unacknowledgedCritical > 1 ? "s" : ""}
              </span>
            </div>
          )}

          <Button
            variant="outline"
            size="sm"
            onClick={handleSave}
            disabled={isSaving || isFinalized}
            className="gap-1.5"
          >
            {isSaving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : saveStatus === "saved" ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-green-400" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            {saveStatus === "saved" ? "Saved!" : "Save Draft"}
          </Button>

          {!isFinalized ? (
            <Button
              size="sm"
              variant="success"
              disabled={isApproving || isHydrating}
              className="gap-1.5"
              onClick={handleFinalize}
            >
              {isApproving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              End &amp; Seal EMR
            </Button>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {approvedHash ? (
                <Link
                  href={`/verify/${approvedHash}`}
                  target="_blank"
                  className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25 transition-colors"
                >
                  <ShieldCheck className="w-3 h-3" />
                  <span>Sealed · Verify QR ({approvedHash.slice(0, 8)})</span>
                </Link>
              ) : (
                <Badge variant="success" className="text-[10px] py-1 px-2.5">
                  <CheckCircle2 className="w-3 h-3 mr-1" /> Sealed
                </Badge>
              )}
              {approvedVersionId ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setStudioOpen(true)}
                  className="gap-1.5 bg-blue-600 hover:bg-blue-700 text-white"
                >
                  <FileText className="w-3.5 h-3.5" />
                  A4 QR Studio
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  className="gap-1.5 bg-blue-600 hover:bg-blue-700 text-white"
                  onClick={() => setStudioOpen(true)}
                >
                  <FileText className="w-3.5 h-3.5" />
                  Preview Report
                </Button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ─── Action Error Alert & 3-Agent Pipeline Strip ─────────── */}
      {actionError && (
        <div className="mx-6 mt-2 px-3.5 py-2 rounded-lg border border-red-500/40 bg-red-500/10 flex items-center justify-between gap-2">
          <span className="text-xs text-red-300">{actionError}</span>
          <button onClick={() => setActionError(null)} className="text-red-300 hover:text-white">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="px-6 pt-3 shrink-0 space-y-2">
        <AgentPipelineStrip
          scribe={scribeStage}
          safety={safetyStage}
          translator={translatorStage}
          transportMode={sttMode}
          onRunManual={() => void triggerExtractionNow()}
          disabled={isFinalized || segments.length === 0}
        />

        {!isFinalized && (
          <DemoCaseSimulator
            disabled={isHydrating || !activeConsultationId}
            onInjectTurn={(text, spk) => addManualSegment(text, spk)}
          />
        )}

        <ClinicalRadar
          prompts={gapPrompts}
          onDismiss={(prompt) => setGapPrompts((prev) => prev.filter((p) => p !== prompt))}
          onDismissAll={() => setGapPrompts([])}
          onSelectPrompt={(prompt) => addManualSegment(`Follow-up check: ${prompt}`, "doctor")}
        />
      </div>

      {/* ─── Rural Mode Banner (offline / pending sync) ──────── */}
      <RuralModeIndicator
        isOnline={isOnline}
        isSyncing={isSyncing}
        pendingCount={offlineStats.pending}
        lastSyncAt={lastSyncAt}
        onSyncNow={syncNow}
        variant="banner"
      />

      {/* ─── Mobile/Tablet Zone Switcher (<1024px) ───────────────── */}
      <div className="lg:hidden px-4 pt-3 shrink-0">
        <SegmentedControl
          value={mobileZone}
          onChange={setMobileZone}
          size="sm"
          className="w-full grid grid-cols-3"
          options={[
            { key: "transcript", label: "Transcript", count: segments.length },
            { key: "emr", label: "Live EMR" },
            {
              key: "copilot",
              label: "Co-Pilot",
              count: safety_alerts.filter((a) => !a.acknowledged).length || undefined,
            },
          ]}
        />
      </div>

      {/* ─── Main 3-column layout ────────────────────────────────── */}
      <div className="flex flex-col lg:flex-row flex-1 overflow-y-auto lg:overflow-hidden">
        {/* Left: Live Transcript */}
        <div
          className={cn(
            "w-full lg:w-[30%] border-b lg:border-b-0 lg:border-r border-[var(--border)] p-4 lg:overflow-hidden flex-col",
            mobileZone === "transcript" ? "flex flex-1 min-h-[420px]" : "hidden lg:flex"
          )}
        >
          <LiveTranscriptPanel
            isRecording={isRecording}
            isConnecting={isConnecting}
            segments={segments}
            interimText={interimText}
            detectedLanguage={detectedLanguage}
            wordCount={wordCount}
            durationMs={durationMs}
            error={error}
            onStart={startRecording}
            onStop={stopRecording}
            onReset={resetTranscript}
            highlightedSegmentIds={highlightedSegmentIds}
            onSelectSegment={handleSelectTranscriptSegment}
            onAddManualSegment={
              !isFinalized ? (text, spk) => void addManualSegment(text, spk) : undefined
            }
            className="flex-1"
          />
        </div>

        {/* Center: EMR Live Panel */}
        <div
          className={cn(
            "flex-1 p-4 lg:overflow-y-auto space-y-4",
            mobileZone === "emr" ? "block" : "hidden lg:block"
          )}
        >
          <div>
            <div className="flex items-center gap-2 mb-3">
              <FileText className="w-4 h-4 text-[var(--foreground-subtle)]" />
              <h2 className="text-xs font-semibold text-[var(--foreground)]">Live EMR Extraction</h2>
              <Badge variant="default" className="text-[9px] ml-auto">
                Clinician-Reviewed
              </Badge>
            </div>
            <EMRLivePanel
              provenance={provenance}
              highlightedEmrFields={highlightedEmrFields}
              onClinicianFieldEdit={handleClinicianFieldEdit}
              onUnlockField={handleUnlockField}
              onHighlightSegments={(ids) => {
                setHighlightedSegmentIds(ids);
                setHighlightedEmrFields([]);
              }}
              followUpDueAt={followUpDueAt}
              followUpEvidence={followUpEvidence}
              onFollowUpChange={(iso) => {
                setFollowUpDueAt(iso);
                void persistEmrDraft({}, "follow_up_due_at", undefined, iso);
              }}
            />
          </div>

          {/* Patient Voice Consent */}
          <Card className="border-[var(--border)]">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-xs">
                <Mic className="w-3.5 h-3.5 text-blue-400" />
                Patient Voice Consent
                <Badge className="ml-auto text-[9px] bg-blue-500/15 text-blue-400 border-blue-500/25">
                  DISHA Compliant
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ConsentRecorder consultationId={activeConsultationId} />
            </CardContent>
          </Card>

          {/* Post-Visit XAI Patient Summary */}
          <Card className="border-[var(--border)]">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-xs">
                <Sparkles className="w-3.5 h-3.5 text-violet-400" />
                Patient-Friendly Summary
                <Badge className="ml-auto text-[9px] bg-violet-500/15 text-violet-400 border-violet-500/25">
                  XAI + TTS
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <PatientSummaryPanel
                emr={emr_entry}
                patientName={patientName}
                consultationId={activeConsultationId}
                initialSummary={vernacularSummary}
                onLanguageChange={(lang) => setTargetLang(lang)}
              />
            </CardContent>
          </Card>
        </div>

        {/* Right: Safety + Differentials + Billing + Cost + Audit */}
        <div
          className={cn(
            "w-full lg:w-[28%] border-t lg:border-t-0 lg:border-l border-[var(--border)] p-4 lg:overflow-y-auto space-y-4",
            mobileZone === "copilot" ? "block" : "hidden lg:block"
          )}
        >
          <Card className="border-[var(--border)]">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-xs">
                <AlertTriangle className="w-3.5 h-3.5 text-red-400" />
                Safety Guard
                {safety_alerts.filter((a) => !a.acknowledged).length > 0 && (
                  <Badge variant="destructive" className="ml-auto text-[9px]">
                    {safety_alerts.filter((a) => !a.acknowledged).length}
                  </Badge>
                )}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <SafetyAlertSidebar alerts={safety_alerts} onAcknowledge={acknowledgeAlert} />
            </CardContent>
          </Card>

          <Card className="border-[var(--border)]">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-xs">
                <Brain className="w-3.5 h-3.5 text-purple-400" />
                Differentials
                <Badge variant="secondary" className="ml-auto text-[9px]">
                  {epiInfo ? `${epiInfo.season.replace("_", "-")} AI` : "AI"}
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <DifferentialPanel differentials={differentials} epiInfo={epiInfo} />
            </CardContent>
          </Card>

          <LiveBillingPanel durationMs={durationMs} transcript={transcript} />

          <Card className="border-[var(--border)]">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-xs">
                <Pill className="w-3.5 h-3.5 text-green-400" />
                Jan Aushadhi Pricing
                <Badge className="ml-auto text-[9px] bg-green-500/15 text-green-400 border-green-500/25">
                  Save ₹
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <DrugCostPanel medications={emr_entry.medications ?? []} />
            </CardContent>
          </Card>

          <Card className="border-[var(--border)]">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-xs">
                <ShieldCheck className="w-3.5 h-3.5 text-indigo-400" />
                Audit Trail
                {audit_entries.length > 0 && (
                  <Badge className="ml-auto text-[9px] bg-indigo-500/15 text-indigo-400 border-indigo-500/25">
                    {audit_entries.length} events
                  </Badge>
                )}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <AuditTrailPanel entries={audit_entries} consultationId={activeConsultationId} />
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
