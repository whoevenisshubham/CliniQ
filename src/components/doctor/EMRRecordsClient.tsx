"use client";

import React, { useState, useMemo, useEffect, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  ClipboardList, Search, Filter, FileText, Calendar, Clock,
  User, Stethoscope, Pill, FlaskConical, Activity, ChevronRight,
  ChevronDown, ChevronUp, AlertTriangle, CheckCircle2, Download,
  Printer, Eye, X, Heart, Thermometer, Droplets, Wind, Loader2, RefreshCw
} from "lucide-react";
import { PrescriptionStudioModal } from "@/components/consultation/PrescriptionStudioModal";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn, formatDate, getInitials } from "@/lib/utils";

interface EMRRecord {
  id: string;
  consultation_id: string;
  patient_name: string;
  patient_age: number;
  patient_gender: string;
  patient_id: string;
  doctor_name: string;
  date: string;
  consultation_type: "general" | "followup" | "emergency";
  status: "completed" | "in-review" | "draft";
  chief_complaint: string;
  vitals: {
    bp_systolic?: number;
    bp_diastolic?: number;
    heart_rate?: number;
    temperature?: number;
    spo2?: number;
    weight?: number;
    height?: number;
    respiratory_rate?: number;
  };
  symptoms: string[];
  diagnosis: string[];
  icd_codes: Array<{ code: string; description: string; confidence: number }>;
  medications: Array<{ name: string; dosage: string; frequency: string; duration: string; route: string }>;
  lab_tests_ordered: string[];
  physical_examination: string;
  clinical_summary: string;
  gap_prompts: string[];
  missing_fields: string[];
  verification_hash?: string | null;
}

function computeAgeYears(dob?: string | null): number {
  if (!dob) return 0;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return 0;
  return Math.max(0, new Date().getFullYear() - d.getFullYear());
}

function getEmrStats(records: EMRRecord[]) {
  const weekAgo = Date.now() - 7 * 86400_000;
  return [
    { label: "Total Records", value: records.length.toString(), icon: ClipboardList, color: "text-blue-400", bg: "bg-blue-500/10" },
    { label: "This Week", value: records.filter((r) => new Date(r.date).getTime() > weekAgo).length.toString(), icon: Calendar, color: "text-green-400", bg: "bg-green-500/10" },
    { label: "Pending Review", value: records.filter((r) => r.status === "in-review" || r.status === "draft").length.toString(), icon: Clock, color: "text-amber-400", bg: "bg-amber-500/10" },
    { label: "ICD Codes Mapped", value: records.reduce((sum, r) => sum + r.icd_codes.length, 0).toString(), icon: Activity, color: "text-purple-400", bg: "bg-purple-500/10" },
  ];
}

// ─── Status & consultation type config ────────────────────────────────────────

const STATUS_CONFIG = {
  completed: { label: "Completed", variant: "success" as const, icon: CheckCircle2 },
  "in-review": { label: "In Review", variant: "warning" as const, icon: Clock },
  draft: { label: "Draft", variant: "secondary" as const, icon: FileText },
};

const TYPE_CONFIG = {
  general: { label: "General", color: "text-blue-400 bg-blue-500/10" },
  followup: { label: "Follow-up", color: "text-purple-400 bg-purple-500/10" },
  emergency: { label: "Emergency", color: "text-red-400 bg-red-500/10" },
};

// ─── EMR Detail View ──────────────────────────────────────────────────────────

function EMRDetail({ record, onClose }: { record: EMRRecord; onClose: () => void }) {
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set(["vitals", "diagnosis", "medications", "summary"]));
  const [studioOpen, setStudioOpen] = useState(false);

  const toggleSection = (key: string) => {
    setExpandedSections(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  const statusCfg = STATUS_CONFIG[record.status as keyof typeof STATUS_CONFIG] || STATUS_CONFIG.completed;
  const typeCfg = TYPE_CONFIG[record.consultation_type as keyof typeof TYPE_CONFIG] || TYPE_CONFIG.general;
  const StatusIcon = statusCfg.icon;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <motion.div
        initial={{ x: 600 }}
        animate={{ x: 0 }}
        exit={{ x: 600 }}
        transition={{ type: "spring", stiffness: 300, damping: 30 }}
        className="w-full max-w-2xl bg-[var(--background)] border-l border-[var(--border)] overflow-y-auto"
      >
        {/* Header */}
        <div className="sticky top-0 bg-[var(--background)]/95 backdrop-blur-sm border-b border-[var(--border)] px-6 py-4 z-10">
          <div className="flex items-start justify-between">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <Badge variant={statusCfg.variant} className="gap-1">
                  <StatusIcon className="w-3 h-3" />
                  {statusCfg.label}
                </Badge>
                <span className={cn("px-2 py-0.5 rounded-md text-[10px] font-medium", typeCfg.color)}>{typeCfg.label}</span>
                <span className="text-[10px] text-[var(--foreground-subtle)] font-mono">{record.id.toUpperCase()}</span>
              </div>
              <h2 className="text-base font-bold text-[var(--foreground)]">{record.patient_name}</h2>
              <p className="text-xs text-[var(--foreground-muted)]">
                {record.patient_age}{record.patient_gender} · {formatDate(record.date)} · {record.doctor_name}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {record.verification_hash && (
                <a
                  href={`/verify/${record.verification_hash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs font-medium hover:bg-emerald-500/20 transition-colors"
                >
                  <CheckCircle2 className="w-3 h-3" /> Verify Seal
                </a>
              )}
              {record.status === "completed" ? (
                <Button type="button" variant="outline" size="sm" onClick={() => setStudioOpen(true)} className="gap-1 text-xs">
                  <Printer className="w-3 h-3" /> A4 QR Studio
                </Button>
              ) : (
                <Button type="button" variant="outline" size="sm" onClick={() => window.print()} className="gap-1 text-xs">
                  <Printer className="w-3 h-3" /> Print
                </Button>
              )}
              <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-[var(--surface)] text-[var(--foreground-subtle)]">
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        <div className="px-6 py-4 space-y-4">
          {/* Chief Complaint */}
          <div className="p-3 rounded-xl bg-blue-500/8 border border-blue-500/20">
            <p className="text-[10px] uppercase tracking-wider text-blue-400 font-semibold mb-1">Chief Complaint</p>
            <p className="text-sm text-[var(--foreground)]">{record.chief_complaint}</p>
          </div>

          {/* Vitals */}
          <CollapsibleSection
            title="Vitals"
            icon={<Heart className="w-3.5 h-3.5 text-red-400" />}
            isOpen={expandedSections.has("vitals")}
            onToggle={() => toggleSection("vitals")}
          >
            <div className="grid grid-cols-4 gap-2">
              {[
                { label: "BP", value: record.vitals.bp_systolic ? `${record.vitals.bp_systolic}/${record.vitals.bp_diastolic ?? "—"}` : "—", unit: "mmHg", icon: Activity, alert: (record.vitals.bp_systolic ?? 0) > 140 },
                { label: "Heart Rate", value: record.vitals.heart_rate?.toString() ?? "—", unit: "bpm", icon: Heart, alert: (record.vitals.heart_rate ?? 0) > 100 },
                { label: "Temp", value: record.vitals.temperature?.toString() ?? "—", unit: "°F", icon: Thermometer, alert: (record.vitals.temperature ?? 0) > 100 },
                { label: "SpO₂", value: record.vitals.spo2?.toString() ?? "—", unit: "%", icon: Droplets, alert: typeof record.vitals.spo2 === "number" && record.vitals.spo2 < 94 },
                { label: "Weight", value: record.vitals.weight?.toString() ?? "—", unit: "kg", icon: User, alert: false },
                { label: "Height", value: record.vitals.height?.toString() ?? "—", unit: "cm", icon: User, alert: false },
                { label: "RR", value: record.vitals.respiratory_rate?.toString() ?? "—", unit: "/min", icon: Wind, alert: (record.vitals.respiratory_rate ?? 0) > 24 },
                { label: "BMI", value: record.vitals.weight && record.vitals.height ? (record.vitals.weight / ((record.vitals.height / 100) ** 2)).toFixed(1) : "—", unit: "kg/m²", icon: Activity, alert: false },
              ].map((v) => {
                const Icon = v.icon;
                return (
                  <div key={v.label} className={cn(
                    "p-2 rounded-lg border text-center",
                    v.alert ? "border-red-500/30 bg-red-500/5" : "border-[var(--border)] bg-[var(--surface)]"
                  )}>
                    <p className="text-[9px] text-[var(--foreground-subtle)] flex items-center justify-center gap-1">
                      <Icon className="w-2.5 h-2.5" /> {v.label}
                    </p>
                    <p className={cn("text-sm font-bold mt-0.5", v.alert ? "text-red-400" : "text-[var(--foreground)]")}>{v.value}</p>
                    <p className="text-[9px] text-[var(--foreground-subtle)]">{v.unit}</p>
                  </div>
                );
              })}
            </div>
          </CollapsibleSection>

          {/* Symptoms */}
          <CollapsibleSection
            title={`Symptoms (${record.symptoms.length})`}
            icon={<AlertTriangle className="w-3.5 h-3.5 text-amber-400" />}
            isOpen={expandedSections.has("symptoms")}
            onToggle={() => toggleSection("symptoms")}
          >
            <div className="flex flex-wrap gap-1.5">
              {record.symptoms.map((s) => (
                <Badge key={s} variant="warning" className="text-[10px]">{s}</Badge>
              ))}
            </div>
          </CollapsibleSection>

          {/* Diagnosis + ICD Codes */}
          <CollapsibleSection
            title="Diagnosis & ICD Codes"
            icon={<Stethoscope className="w-3.5 h-3.5 text-blue-400" />}
            isOpen={expandedSections.has("diagnosis")}
            onToggle={() => toggleSection("diagnosis")}
          >
            <div className="space-y-2">
              {record.diagnosis.map((d, i) => (
                <div key={i} className="flex items-start gap-2">
                  <div className="w-5 h-5 rounded-full bg-blue-500/20 flex items-center justify-center shrink-0 mt-0.5">
                    <span className="text-[9px] font-bold text-blue-400">{i + 1}</span>
                  </div>
                  <p className="text-sm text-[var(--foreground)]">{d}</p>
                </div>
              ))}
              <div className="mt-3 space-y-1.5">
                <p className="text-[10px] uppercase tracking-wider text-[var(--foreground-subtle)] font-semibold">ICD-10 Codes</p>
                {record.icd_codes.map((code) => (
                  <div key={code.code} className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--border)]">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="font-mono text-[10px]">{code.code}</Badge>
                      <span className="text-xs text-[var(--foreground-muted)]">{code.description}</span>
                    </div>
                    <Badge variant={code.confidence >= 90 ? "success" : code.confidence >= 70 ? "warning" : "secondary"} className="text-[9px]">
                      {code.confidence}%
                    </Badge>
                  </div>
                ))}
              </div>
            </div>
          </CollapsibleSection>

          {/* Medications */}
          <CollapsibleSection
            title={`Medications (${record.medications.length})`}
            icon={<Pill className="w-3.5 h-3.5 text-green-400" />}
            isOpen={expandedSections.has("medications")}
            onToggle={() => toggleSection("medications")}
          >
            <div className="space-y-2">
              {record.medications.map((med, i) => (
                <div key={i} className="flex items-start gap-3 p-2.5 rounded-lg bg-[var(--surface)] border border-[var(--border)]">
                  <div className="w-7 h-7 rounded-lg bg-green-500/10 flex items-center justify-center shrink-0">
                    <Pill className="w-3.5 h-3.5 text-green-400" />
                  </div>
                  <div className="flex-1">
                    <p className="text-sm font-medium text-[var(--foreground)]">{med.name} <span className="text-[var(--foreground-muted)]">— {med.dosage}</span></p>
                    <p className="text-xs text-[var(--foreground-muted)]">{med.frequency} · {med.duration} · {med.route}</p>
                  </div>
                </div>
              ))}
            </div>
          </CollapsibleSection>

          {/* Lab Tests */}
          <CollapsibleSection
            title={`Lab Tests Ordered (${record.lab_tests_ordered.length})`}
            icon={<FlaskConical className="w-3.5 h-3.5 text-purple-400" />}
            isOpen={expandedSections.has("labs")}
            onToggle={() => toggleSection("labs")}
          >
            <div className="flex flex-wrap gap-1.5">
              {record.lab_tests_ordered.map((t) => (
                <Badge key={t} variant="default" className="text-[10px]">{t}</Badge>
              ))}
            </div>
          </CollapsibleSection>

          {/* Physical Examination */}
          <CollapsibleSection
            title="Physical Examination"
            icon={<Stethoscope className="w-3.5 h-3.5 text-teal-400" />}
            isOpen={expandedSections.has("pe")}
            onToggle={() => toggleSection("pe")}
          >
            <p className="text-xs text-[var(--foreground-muted)] leading-relaxed">{record.physical_examination}</p>
          </CollapsibleSection>

          {/* Clinical Summary */}
          <CollapsibleSection
            title="Clinical Summary"
            icon={<FileText className="w-3.5 h-3.5 text-cyan-400" />}
            isOpen={expandedSections.has("summary")}
            onToggle={() => toggleSection("summary")}
          >
            <div className="p-3 rounded-xl bg-cyan-500/8 border border-cyan-500/20">
              <p className="text-sm text-[var(--foreground)] leading-relaxed">{record.clinical_summary}</p>
            </div>
          </CollapsibleSection>

          {/* Gap Prompts / Missing Fields */}
          {(record.gap_prompts.length > 0 || record.missing_fields.length > 0) && (
            <div className="p-3 rounded-xl bg-amber-500/8 border border-amber-500/20">
              <p className="text-[10px] uppercase tracking-wider text-amber-400 font-semibold mb-2 flex items-center gap-1">
                <AlertTriangle className="w-3 h-3" /> AI Suggestions
              </p>
              <ul className="space-y-1">
                {[...record.gap_prompts, ...record.missing_fields].map((g, i) => (
                  <li key={i} className="flex items-center gap-1.5 text-xs text-amber-300">
                    <ChevronRight className="w-3 h-3 shrink-0" />
                    {g}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </motion.div>

      <PrescriptionStudioModal
        open={studioOpen}
        onClose={() => setStudioOpen(false)}
        emrVersionId={record.status === "completed" ? record.id : null}
        verificationHash={record.verification_hash ?? null}
        patientName={record.patient_name}
        vernacularText={record.clinical_summary}
      />
    </motion.div>
  );
}

// ─── Collapsible Section ──────────────────────────────────────────────────────

function CollapsibleSection({ title, icon, isOpen, onToggle, children }: {
  title: string;
  icon: React.ReactNode;
  isOpen: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="border border-[var(--border)] rounded-xl overflow-hidden">
      <button
        onClick={onToggle}
        className="w-full flex items-center gap-2 px-4 py-2.5 hover:bg-[var(--surface-elevated)] transition-colors"
      >
        {icon}
        <span className="text-xs font-semibold text-[var(--foreground)] flex-1 text-left">{title}</span>
        {isOpen ? <ChevronUp className="w-3.5 h-3.5 text-[var(--foreground-subtle)]" /> : <ChevronDown className="w-3.5 h-3.5 text-[var(--foreground-subtle)]" />}
      </button>
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <div className="px-4 pb-3">
              {children}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ─── EMR Row ──────────────────────────────────────────────────────────────────

function EMRRow({ record, index, onClick }: { record: EMRRecord; index: number; onClick: () => void }) {
  const statusCfg = STATUS_CONFIG[record.status as keyof typeof STATUS_CONFIG] || STATUS_CONFIG.completed;
  const typeCfg = TYPE_CONFIG[record.consultation_type as keyof typeof TYPE_CONFIG] || TYPE_CONFIG.general;
  const StatusIcon = statusCfg.icon;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.03 }}
      onClick={onClick}
      className="flex items-center gap-4 p-3.5 rounded-xl border border-[var(--border)] hover:bg-[var(--surface-elevated)] transition-all cursor-pointer group"
    >
      {/* Avatar */}
      <div className="w-10 h-10 rounded-full bg-blue-500/20 flex items-center justify-center text-xs font-bold text-blue-400 shrink-0">
        {getInitials(record.patient_name)}
      </div>

      {/* Info */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <p className="text-sm font-medium text-[var(--foreground)] truncate">{record.patient_name}</p>
          <span className="text-[10px] text-[var(--foreground-subtle)]">{record.patient_age}{record.patient_gender}</span>
          <Badge variant={statusCfg.variant} className="text-[9px] py-0 px-1.5 h-3.5 gap-0.5">
            <StatusIcon className="w-2.5 h-2.5" /> {statusCfg.label}
          </Badge>
        </div>
        <p className="text-xs text-[var(--foreground-muted)] truncate mt-0.5">{record.chief_complaint}</p>
      </div>

      {/* Type */}
      <span className={cn("px-2 py-0.5 rounded-md text-[10px] font-medium shrink-0", typeCfg.color)}>
        {typeCfg.label}
      </span>

      {/* Dx count */}
      <div className="text-center shrink-0">
        <p className="text-[10px] text-[var(--foreground-subtle)]">Diagnoses</p>
        <p className="text-xs font-bold text-[var(--foreground)]">{record.diagnosis.length}</p>
      </div>

      {/* Meds count */}
      <div className="text-center shrink-0">
        <p className="text-[10px] text-[var(--foreground-subtle)]">Meds</p>
        <p className="text-xs font-bold text-[var(--foreground)]">{record.medications.length}</p>
      </div>

      {/* Date */}
      <div className="text-right shrink-0">
        <p className="text-xs font-medium text-[var(--foreground-muted)]">{formatDate(record.date)}</p>
        <p className="text-[10px] text-[var(--foreground-subtle)]">{record.doctor_name}</p>
      </div>

      <ChevronRight className="w-4 h-4 text-[var(--foreground-subtle)] opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
    </motion.div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

interface EMRRecordsClientProps {
  user: { id: string; name: string; email: string; role: string };
}

export function EMRRecordsClient({ user }: EMRRecordsClientProps) {
  const [records, setRecords] = useState<EMRRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "completed" | "in-review" | "draft">("all");
  const [typeFilter, setTypeFilter] = useState<"all" | "general" | "followup" | "emergency">("all");
  const [selectedRecord, setSelectedRecord] = useState<EMRRecord | null>(null);

  const loadRecords = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/consultations", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        consultations?: Array<{
          id: string;
          patient_id: string;
          status: string;
          started_at: string;
          consultation_type?: string;
          chief_complaint?: string | null;
          patients?: { name?: string; dob?: string | null; gender?: string | null } | null;
          doctor?: { name?: string } | null;
          clinical_drafts?: Array<{
            snapshot?: Record<string, unknown>;
            icd_codes?: Array<{ code: string; description: string; confidence?: number }>;
            gap_prompts?: string[];
          }>;
          emr_versions?: Array<{
            id: string;
            version_no: number;
            verification_hash?: string | null;
            snapshot?: Record<string, unknown>;
            icd_codes?: Array<{ code: string; description: string; confidence?: number }>;
            reviewed_at?: string;
          }>;
        }>;
      };

      const mapped: EMRRecord[] = (json.consultations ?? []).map((c) => {
        const ver = c.emr_versions?.[0];
        const draft = c.clinical_drafts?.[0];
        const snap = (ver?.snapshot ?? draft?.snapshot ?? {}) as {
          chief_complaint?: string | null;
          physical_examination?: string | null;
          symptoms?: string[];
          diagnosis?: string[];
          medications?: Array<{ name: string; dose?: string | null; dosage?: string | null; frequency?: string | null; duration?: string | null; route?: string | null }>;
          lab_tests_ordered?: string[];
          vitals?: Array<{ name: string; value: number | null }>;
          clinical_summary?: string | null;
        };
        const vitalsFlat: EMRRecord["vitals"] = {};
        if (Array.isArray(snap.vitals)) {
          for (const v of snap.vitals) {
            if (typeof v.value === "number") {
              (vitalsFlat as Record<string, number>)[v.name] = v.value;
            }
          }
        }
        const icds = (ver?.icd_codes ?? draft?.icd_codes ?? []).map((x) => ({
          code: x.code,
          description: x.description,
          confidence: typeof x.confidence === "number" ? Math.round(x.confidence * (x.confidence <= 1 ? 100 : 1)) : 90,
        }));
        return {
          id: ver?.id ?? c.id,
          consultation_id: c.id,
          patient_name: c.patients?.name ?? "Patient",
          patient_age: computeAgeYears(c.patients?.dob),
          patient_gender: c.patients?.gender ?? "—",
          patient_id: c.patient_id,
          doctor_name: c.doctor?.name ?? `Dr. ${user.name}`,
          date: (ver?.reviewed_at ?? c.started_at ?? new Date().toISOString()).slice(0, 10),
          consultation_type:
            c.consultation_type === "followup" || c.consultation_type === "emergency"
              ? c.consultation_type
              : "general",
          status: c.status === "completed" ? "completed" : c.status === "active" ? "in-review" : "draft",
          chief_complaint: snap.chief_complaint || c.chief_complaint || "OPD Consultation",
          vitals: vitalsFlat,
          symptoms: snap.symptoms ?? [],
          diagnosis: snap.diagnosis ?? [],
          icd_codes: icds,
          medications: (snap.medications ?? []).map((m) => ({
            name: m.name,
            dosage: m.dose ?? m.dosage ?? "—",
            frequency: m.frequency ?? "—",
            duration: m.duration ?? "—",
            route: m.route ?? "Oral",
          })),
          lab_tests_ordered: snap.lab_tests_ordered ?? [],
          physical_examination: snap.physical_examination ?? "",
          clinical_summary: snap.clinical_summary ?? "",
          gap_prompts: draft?.gap_prompts ?? [],
          missing_fields: [],
          verification_hash: ver?.verification_hash ?? null,
        };
      });
      setRecords(mapped);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load EMR records.");
    } finally {
      setIsLoading(false);
    }
  }, [user.name]);

  useEffect(() => {
    void loadRecords();
  }, [loadRecords]);

  const STATS = useMemo(() => getEmrStats(records), [records]);

  const filteredRecords = useMemo(() => {
    return records.filter((r) => {
      const matchesSearch =
        r.patient_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        r.chief_complaint.toLowerCase().includes(searchQuery.toLowerCase()) ||
        r.diagnosis.some((d) => d.toLowerCase().includes(searchQuery.toLowerCase())) ||
        r.icd_codes.some((c) => c.code.toLowerCase().includes(searchQuery.toLowerCase()) || c.description.toLowerCase().includes(searchQuery.toLowerCase()));
      if (!matchesSearch) return false;
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (typeFilter !== "all" && r.consultation_type !== typeFilter) return false;
      return true;
    });
  }, [records, searchQuery, statusFilter, typeFilter]);

  return (
    <div className="p-6 space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-xl font-bold text-[var(--foreground)] flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-blue-400" />
            EMR Records
          </h1>
          <p className="text-sm text-[var(--foreground-muted)] mt-0.5">
            {records.length} records · ABDM-compliant electronic medical records
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => void loadRecords()} className="gap-1.5 text-xs">
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-500/30 bg-red-500/10 flex items-center justify-between text-xs text-red-300">
          <span>{error}</span>
          <Button size="sm" variant="outline" onClick={() => void loadRecords()}>Retry</Button>
        </div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {STATS.map((stat, i) => {
          const Icon = stat.icon;
          return (
            <motion.div key={stat.label} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}>
              <Card className="border-[var(--border)]">
                <CardContent className="p-4">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-xs text-[var(--foreground-subtle)]">{stat.label}</p>
                      <p className="text-2xl font-bold text-[var(--foreground)] mt-0.5">{stat.value}</p>
                    </div>
                    <div className={cn("flex items-center justify-center w-9 h-9 rounded-lg", stat.bg)}>
                      <Icon className={cn("w-4 h-4", stat.color)} />
                    </div>
                  </div>
                </CardContent>
              </Card>
            </motion.div>
          );
        })}
      </div>

      {/* Search & Filters */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--foreground-subtle)]" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by patient, complaint, diagnosis, or ICD code..."
            className="w-full pl-9 pr-4 py-2 text-sm bg-[var(--surface)] border border-[var(--border)] rounded-xl text-[var(--foreground)] placeholder-[var(--foreground-subtle)] focus:outline-none focus:border-blue-500/50 transition-colors"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
          className="px-3 py-2 rounded-lg text-xs bg-[var(--surface)] border border-[var(--border)] text-[var(--foreground-muted)] focus:outline-none cursor-pointer"
        >
          <option value="all">All Status</option>
          <option value="completed">Completed</option>
          <option value="in-review">In Review</option>
          <option value="draft">Draft</option>
        </select>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
          className="px-3 py-2 rounded-lg text-xs bg-[var(--surface)] border border-[var(--border)] text-[var(--foreground-muted)] focus:outline-none cursor-pointer"
        >
          <option value="all">All Types</option>
          <option value="general">General</option>
          <option value="followup">Follow-up</option>
          <option value="emergency">Emergency</option>
        </select>
      </div>

      {/* Records List */}
      <div className="space-y-2">
        {isLoading ? (
          <div className="flex items-center justify-center py-16 text-xs text-[var(--foreground-subtle)] gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading EMR records...
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-[var(--foreground-subtle)]">
            <ClipboardList className="w-10 h-10 mb-3 opacity-30" />
            <p className="text-sm">No records match your search</p>
            <p className="text-xs mt-1">Try adjusting your filters</p>
          </div>
        ) : (
          filteredRecords.map((record, i) => (
            <EMRRow
              key={record.id}
              record={record}
              index={i}
              onClick={() => setSelectedRecord(record)}
            />
          ))
        )}
      </div>

      {/* Detail Drawer */}
      <AnimatePresence>
        {selectedRecord && (
          <EMRDetail record={selectedRecord} onClose={() => setSelectedRecord(null)} />
        )}
      </AnimatePresence>
    </div>
  );
}
