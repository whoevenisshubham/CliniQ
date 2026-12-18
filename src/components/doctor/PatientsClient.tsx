"use client";

import React, { useState, useMemo, useEffect, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import Link from "next/link";
import {
  Users, Search, Plus, ChevronRight, Filter, Phone,
  Stethoscope, AlertTriangle, Calendar, Heart, Droplets,
  Shield, FileText, Activity, Clock, MapPin, X,
  ChevronDown, ChevronUp, Eye, Edit3, Download, Loader2, RefreshCw
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState, ErrorState, LoadingSkeletonGrid } from "@/components/ui/state-panels";
import type { ColumnDef } from "@tanstack/react-table";
import { PatientDigitalTwin } from "@/components/shared/PatientDigitalTwin";
import { cn, formatDate, getInitials } from "@/lib/utils";

interface PatientType {
  id: string;
  name: string;
  age: number;
  gender: "M" | "F" | "Other";
  phone: string;
  blood_group: string;
  dob: string;
  abha_id: string;
  address: string;
  allergies: string[];
  chronic_conditions: string[];
  emergency_contact: string;
  last_visit: string;
  total_visits: number;
  status: "active" | "inactive";
  insurance: string;
  vitals: { bp: string; sugar: string; weight: string };
  upcoming_appointment: string | null;
  risk_level: "low" | "high" | "critical";
}

function getPatientStats(patients: PatientType[]) {
  return [
    { label: "Total Patients", value: patients.length.toString(), icon: Users, color: "text-blue-400", bg: "bg-blue-500/10" },
    { label: "High Risk", value: patients.filter((p) => p.risk_level === "critical" || p.risk_level === "high").length.toString(), icon: AlertTriangle, color: "text-red-400", bg: "bg-red-500/10" },
    { label: "Upcoming Appts", value: patients.filter((p) => Boolean(p.upcoming_appointment)).length.toString(), icon: Calendar, color: "text-green-400", bg: "bg-green-500/10" },
    { label: "Active Cases", value: patients.filter((p) => p.status === "active").length.toString(), icon: Activity, color: "text-amber-400", bg: "bg-amber-500/10" },
  ];
}

// ─── Risk level config ────────────────────────────────────────────────────────

const RISK_CONFIG = {
  low: { label: "Low Risk", variant: "success" as const, dot: "bg-green-400" },
  high: { label: "High Risk", variant: "warning" as const, dot: "bg-amber-400" },
  critical: { label: "Critical", variant: "destructive" as const, dot: "bg-red-400" },
};

// ─── Filter options ───────────────────────────────────────────────────────────

type FilterKey = "all" | "critical" | "high" | "low" | "active" | "inactive";
const FILTERS: { key: FilterKey; label: string }[] = [
  { key: "all", label: "All" },
  { key: "critical", label: "Critical" },
  { key: "high", label: "High Risk" },
  { key: "low", label: "Low Risk" },
  { key: "active", label: "Active" },
  { key: "inactive", label: "Inactive" },
];

// ─── Patient Detail Drawer ────────────────────────────────────────────────────

function PatientDetail({ patient, onClose }: { patient: PatientType; onClose: () => void }) {
  const risk = RISK_CONFIG[patient.risk_level];

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <motion.div
        initial={{ x: 400 }}
        animate={{ x: 0 }}
        exit={{ x: 400 }}
        transition={{ type: "spring", stiffness: 300, damping: 30 }}
        className="w-full max-w-lg bg-[var(--background)] border-l border-[var(--border)] overflow-y-auto"
      >
        {/* Header */}
        <div className="sticky top-0 bg-[var(--background)]/95 backdrop-blur-sm border-b border-[var(--border)] px-6 py-4 z-10">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-3">
              <div className={cn(
                "w-12 h-12 rounded-full flex items-center justify-center text-sm font-bold",
                patient.risk_level === "critical" ? "bg-red-500/20 text-red-400" :
                patient.risk_level === "high" ? "bg-amber-500/20 text-amber-400" :
                "bg-blue-500/20 text-blue-400"
              )}>
                {getInitials(patient.name)}
              </div>
              <div>
                <h2 className="text-base font-bold text-[var(--foreground)]">{patient.name}</h2>
                <p className="text-xs text-[var(--foreground-muted)]">
                  {patient.age}{patient.gender} · {patient.blood_group} · ID: {patient.id.toUpperCase()}
                </p>
              </div>
            </div>
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-[var(--surface)] text-[var(--foreground-subtle)]">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex items-center gap-2 mt-3">
            <Badge variant={risk.variant}>{risk.label}</Badge>
            <Badge variant="secondary">{patient.insurance}</Badge>
            <Badge variant="outline" className="font-mono text-[10px]">{patient.abha_id}</Badge>
          </div>
        </div>

        <div className="px-6 py-4 space-y-5">
          {/* Quick Actions */}
          <div className="grid grid-cols-3 gap-2">
            <Link href={`/consultations?patient=${encodeURIComponent(patient.name)}`}>
              <Button variant="outline" size="sm" className="w-full gap-1.5 text-xs">
                <Stethoscope className="w-3.5 h-3.5" /> Consult
              </Button>
            </Link>
            <Link href="/doctor/emr">
              <Button variant="outline" size="sm" className="w-full gap-1.5 text-xs">
                <FileText className="w-3.5 h-3.5" /> EMR
              </Button>
            </Link>
            <a href={`tel:${patient.phone}`}>
              <Button variant="outline" size="sm" className="w-full gap-1.5 text-xs">
                <Phone className="w-3.5 h-3.5" /> Call
              </Button>
            </a>
          </div>

          {/* Contact info */}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-[var(--foreground-subtle)] uppercase tracking-wider">Contact Information</h3>
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-xs text-[var(--foreground-muted)]">
                <Phone className="w-3 h-3 text-[var(--foreground-subtle)]" /> {patient.phone}
              </div>
              <div className="flex items-center gap-2 text-xs text-[var(--foreground-muted)]">
                <MapPin className="w-3 h-3 text-[var(--foreground-subtle)]" /> {patient.address}
              </div>
              <div className="flex items-center gap-2 text-xs text-[var(--foreground-muted)]">
                <Shield className="w-3 h-3 text-[var(--foreground-subtle)]" /> Emergency: {patient.emergency_contact}
              </div>
            </div>
          </div>

          {/* Vitals */}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-[var(--foreground-subtle)] uppercase tracking-wider">Latest Vitals</h3>
            <div className="grid grid-cols-3 gap-2">
              <div className="p-2.5 rounded-lg bg-[var(--surface)] border border-[var(--border)]">
                <p className="text-[10px] text-[var(--foreground-subtle)]">Blood Pressure</p>
                <p className="text-sm font-bold text-[var(--foreground)]">{patient.vitals.bp}</p>
                <p className="text-[10px] text-[var(--foreground-subtle)]">mmHg</p>
              </div>
              <div className="p-2.5 rounded-lg bg-[var(--surface)] border border-[var(--border)]">
                <p className="text-[10px] text-[var(--foreground-subtle)]">Blood Sugar</p>
                <p className="text-sm font-bold text-[var(--foreground)]">{patient.vitals.sugar.replace(" mg/dL", "")}</p>
                <p className="text-[10px] text-[var(--foreground-subtle)]">mg/dL</p>
              </div>
              <div className="p-2.5 rounded-lg bg-[var(--surface)] border border-[var(--border)]">
                <p className="text-[10px] text-[var(--foreground-subtle)]">Weight</p>
                <p className="text-sm font-bold text-[var(--foreground)]">{patient.vitals.weight.replace(" kg", "")}</p>
                <p className="text-[10px] text-[var(--foreground-subtle)]">kg</p>
              </div>
            </div>
          </div>

          {/* Allergies */}
          {patient.allergies.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-red-400 uppercase tracking-wider flex items-center gap-1">
                <AlertTriangle className="w-3 h-3" /> Allergies
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {patient.allergies.map((a) => (
                  <Badge key={a} variant="destructive" className="text-[10px]">{a}</Badge>
                ))}
              </div>
            </div>
          )}

          {/* Chronic Conditions */}
          {patient.chronic_conditions.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-amber-400 uppercase tracking-wider flex items-center gap-1">
                <Heart className="w-3 h-3" /> Chronic Conditions
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {patient.chronic_conditions.map((c) => (
                  <Badge key={c} variant="warning" className="text-[10px]">{c}</Badge>
                ))}
              </div>
            </div>
          )}

          {/* Visit History */}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-[var(--foreground-subtle)] uppercase tracking-wider">Visit History</h3>
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <span className="text-[var(--foreground-muted)]">Total Visits</span>
                <span className="text-[var(--foreground)] font-medium">{patient.total_visits}</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-[var(--foreground-muted)]">Last Visit</span>
                <span className="text-[var(--foreground)] font-medium">{formatDate(patient.last_visit)}</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-[var(--foreground-muted)]">Date of Birth</span>
                <span className="text-[var(--foreground)] font-medium">{formatDate(patient.dob)}</span>
              </div>
              {patient.upcoming_appointment && (
                <div className="flex justify-between text-xs">
                  <span className="text-[var(--foreground-muted)]">Next Appointment</span>
                  <span className="text-green-400 font-medium">{patient.upcoming_appointment}</span>
                </div>
              )}
            </div>
          </div>

          {/* Visit Summary */}
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-[var(--foreground-subtle)] uppercase tracking-wider">Care Summary</h3>
            <div className="p-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-xs text-[var(--foreground-muted)] space-y-1">
              <p>Visits recorded: <strong className="text-[var(--foreground)]">{patient.total_visits}</strong></p>
              <p>Last visit: <strong className="text-[var(--foreground)]">{formatDate(patient.last_visit)}</strong></p>
              {patient.upcoming_appointment && (
                <p>Upcoming: <strong className="text-green-400">{patient.upcoming_appointment}</strong></p>
              )}
            </div>
          </div>

          <PatientDigitalTwin patientId={patient.id} patientName={patient.name} />
        </div>
      </motion.div>
    </motion.div>
  );
}

// ─── Patient Row ──────────────────────────────────────────────────────────────

function PatientRow({ patient, index, onClick }: { patient: PatientType; index: number; onClick: () => void }) {
  const risk = RISK_CONFIG[patient.risk_level];

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.03 }}
      onClick={onClick}
      className={cn(
        "flex items-center gap-4 p-3.5 rounded-xl border transition-all cursor-pointer group",
        patient.risk_level === "critical"
          ? "border-red-500/25 bg-red-500/5 hover:bg-red-500/10"
          : patient.risk_level === "high"
          ? "border-amber-500/20 bg-amber-500/5 hover:bg-amber-500/10"
          : "border-[var(--border)] hover:bg-[var(--surface-elevated)]"
      )}
    >
      {/* Avatar */}
      <div className={cn(
        "flex items-center justify-center w-10 h-10 rounded-full text-xs font-bold shrink-0",
        patient.risk_level === "critical" ? "bg-red-500/20 text-red-400" :
        patient.risk_level === "high" ? "bg-amber-500/20 text-amber-400" :
        "bg-blue-500/20 text-blue-400"
      )}>
        {getInitials(patient.name)}
      </div>

      {/* Info */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <p className="text-sm font-medium text-[var(--foreground)] truncate">{patient.name}</p>
          <span className="text-[10px] text-[var(--foreground-subtle)]">{patient.age}{patient.gender}</span>
          <Badge variant={risk.variant} className="text-[9px] py-0 px-1.5 h-3.5">
            <span className={cn("w-1.5 h-1.5 rounded-full", risk.dot)} />
            {risk.label}
          </Badge>
        </div>
        <div className="flex items-center gap-3 mt-0.5">
          <p className="text-xs text-[var(--foreground-muted)] truncate">
            {patient.chronic_conditions.length > 0 ? patient.chronic_conditions.join(", ") : "No chronic conditions"}
          </p>
        </div>
      </div>

      {/* Allergies indicator */}
      {patient.allergies.length > 0 && (
        <div className="flex items-center gap-1 shrink-0">
          <AlertTriangle className="w-3 h-3 text-red-400" />
          <span className="text-[10px] text-red-400">{patient.allergies.length}</span>
        </div>
      )}

      {/* Blood group */}
      <div className="shrink-0">
        <Badge variant="outline" className="text-[10px] font-mono">
          <Droplets className="w-2.5 h-2.5 mr-0.5" />
          {patient.blood_group}
        </Badge>
      </div>

      {/* Last visit */}
      <div className="text-right shrink-0">
        <p className="text-[10px] text-[var(--foreground-subtle)]">Last visit</p>
        <p className="text-xs font-medium text-[var(--foreground-muted)]">{formatDate(patient.last_visit)}</p>
      </div>

      {/* Arrow */}
      <ChevronRight className="w-4 h-4 text-[var(--foreground-subtle)] opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
    </motion.div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

interface PatientsClientProps {
  user: { id: string; name: string; email: string; role: string };
}

export function PatientsClient({ user }: PatientsClientProps) {
  const [patients, setPatients] = useState<PatientType[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<FilterKey>("all");
  const [selectedPatient, setSelectedPatient] = useState<PatientType | null>(null);
  const [sortBy, setSortBy] = useState<"name" | "risk" | "lastVisit">("risk");
  const [viewMode, setViewMode] = useState<"list" | "table">("table");

  const loadPatients = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/patients", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        patients?: Array<{
          id: string;
          name: string;
          age?: number | null;
          gender?: string | null;
          phone?: string | null;
          blood_group?: string | null;
          dob?: string | null;
          abha_id?: string | null;
          address?: string | null;
          allergies?: string[] | null;
          chronic_conditions?: string[] | null;
          emergency_contact?: string | null;
          last_visit?: string | null;
          total_visits?: number | null;
          status?: string | null;
          risk_level?: string | null;
          latest_vitals?: Record<string, { value?: number; unit?: string }> | null;
          upcoming_appointment?: { date?: string; time_slot?: string } | null;
        }>;
      };
      const mapped: PatientType[] = (json.patients ?? []).map((p) => {
        const lv = p.latest_vitals ?? {};
        const bpStr =
          lv.bp_systolic?.value != null
            ? `${lv.bp_systolic.value}/${lv.bp_diastolic?.value ?? ""}`
            : "—";
        const sugarStr =
          lv.glucose?.value != null
            ? `${lv.glucose.value} ${lv.glucose.unit ?? "mg/dL"}`
            : lv.hba1c?.value != null
            ? `${lv.hba1c.value}% HbA1c`
            : "—";
        const weightStr =
          lv.weight?.value != null ? `${lv.weight.value} ${lv.weight.unit ?? "kg"}` : "—";
        const apptStr = p.upcoming_appointment?.date
          ? [p.upcoming_appointment.date, p.upcoming_appointment.time_slot].filter(Boolean).join(" · ")
          : null;
        return {
          id: p.id,
          name: p.name,
          age: p.age ?? 0,
          gender: p.gender === "M" || p.gender === "F" ? p.gender : "Other",
          phone: p.phone ?? "—",
          blood_group: p.blood_group ?? "—",
          dob: p.dob ?? "—",
          abha_id: p.abha_id ?? "Pending ABHA",
          address: p.address ?? "—",
          allergies: p.allergies ?? [],
          chronic_conditions: p.chronic_conditions ?? [],
          emergency_contact: p.emergency_contact ?? "—",
          last_visit: p.last_visit ?? new Date().toISOString().slice(0, 10),
          total_visits: p.total_visits ?? 0,
          status: p.status === "inactive" ? "inactive" : "active",
          insurance: "Standard OPD",
          vitals: { bp: bpStr, sugar: sugarStr, weight: weightStr },
          upcoming_appointment: apptStr,
          risk_level:
            p.risk_level === "critical" || p.risk_level === "high"
              ? p.risk_level
              : (p.chronic_conditions?.length ?? 0) >= 2
              ? "high"
              : "low",
        };
      });
      setPatients(mapped);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load patient registry.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPatients();
  }, [loadPatients]);

  const STATS = useMemo(() => getPatientStats(patients), [patients]);

  const tableColumns = useMemo<ColumnDef<PatientType>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Patient",
        cell: ({ row }) => {
          const p = row.original;
          return (
            <div className="flex items-center gap-2.5 min-w-[180px]">
              <div className="w-8 h-8 rounded-xl bg-[var(--primary-soft)] text-[var(--primary)] flex items-center justify-center text-[11px] font-bold shrink-0">
                {getInitials(p.name)}
              </div>
              <div className="min-w-0">
                <p className="font-semibold text-[var(--foreground)] truncate">{p.name}</p>
                <p className="text-[11px] font-mono text-[var(--foreground-subtle)]">
                  {p.age}{p.gender} · {p.blood_group}
                </p>
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: "risk_level",
        header: "Risk",
        cell: ({ row }) => {
          const risk = RISK_CONFIG[row.original.risk_level];
          return <Badge variant={risk.variant}>{risk.label}</Badge>;
        },
      },
      {
        id: "conditions",
        header: "Conditions & Allergies",
        cell: ({ row }) => {
          const p = row.original;
          return (
            <div className="space-y-1 max-w-[240px]">
              <p className="text-xs text-[var(--foreground-muted)] truncate">
                {p.chronic_conditions.length > 0 ? p.chronic_conditions.join(", ") : "Routine OPD care"}
              </p>
              {p.allergies.length > 0 && (
                <Badge variant="destructive" className="text-[10px]">
                  Allergy: {p.allergies.slice(0, 2).join(", ")}
                </Badge>
              )}
            </div>
          );
        },
      },
      {
        id: "vitals",
        header: "Latest Vitals",
        cell: ({ row }) => (
          <span className="font-mono text-xs text-[var(--foreground-muted)] tabular-clinical">
            BP {row.original.vitals.bp} · {row.original.vitals.sugar}
          </span>
        ),
      },
      {
        accessorKey: "last_visit",
        header: "Last Visit",
        cell: ({ row }) => (
          <span className="font-mono text-xs text-[var(--foreground-muted)] tabular-clinical">
            {formatDate(row.original.last_visit)}
          </span>
        ),
      },
    ],
    []
  );

  const filteredPatients = useMemo(() => {
    const list = patients.filter((p) => {
      const matchesSearch =
        p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        p.phone.includes(searchQuery) ||
        p.abha_id.toLowerCase().includes(searchQuery.toLowerCase()) ||
        p.chronic_conditions.some((c) => c.toLowerCase().includes(searchQuery.toLowerCase()));
      if (!matchesSearch) return false;

      switch (activeFilter) {
        case "critical": return p.risk_level === "critical";
        case "high": return p.risk_level === "high";
        case "low": return p.risk_level === "low";
        case "active": return p.status === "active";
        case "inactive": return p.status === "inactive";
        default: return true;
      }
    });

    list.sort((a, b) => {
      if (sortBy === "name") return a.name.localeCompare(b.name);
      if (sortBy === "lastVisit") return new Date(b.last_visit).getTime() - new Date(a.last_visit).getTime();
      const riskOrder = { critical: 0, high: 1, low: 2 };
      return riskOrder[a.risk_level] - riskOrder[b.risk_level];
    });

    return list;
  }, [patients, searchQuery, activeFilter, sortBy]);

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto">
      <PageHeader
        eyebrow="Patient Directory & Digital Twin"
        title="Patient Registry"
        description={`${patients.length} clinical records · ${patients.filter((p) => p.status === "active").length} active care relationships`}
        actions={
          <>
            <SegmentedControl
              size="sm"
              value={viewMode}
              onChange={setViewMode}
              options={[
                { key: "table", label: "Table View" },
                { key: "list", label: "Clinical Cards" },
              ]}
            />
            <Button variant="outline" size="sm" onClick={() => void loadPatients()} className="gap-1.5 h-9 text-xs">
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </Button>
            <Link href="/receptionist">
              <Button size="sm" className="gap-1.5 h-9 text-xs">
                <Plus className="w-3.5 h-3.5" />
                Check-In Patient
              </Button>
            </Link>
          </>
        }
      />

      {error && <ErrorState message={error} onRetry={() => void loadPatients()} />}

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          index={0}
          label="Total Patients"
          value={patients.length}
          loading={isLoading}
          icon={Users}
          tone="primary"
          sublabel="Workspace registry"
        />
        <StatCard
          index={1}
          label="High & Critical Risk"
          value={patients.filter((p) => p.risk_level === "critical" || p.risk_level === "high").length}
          loading={isLoading}
          icon={AlertTriangle}
          tone="critical"
          sublabel="Priority clinical tracking"
        />
        <StatCard
          index={2}
          label="Upcoming Appts"
          value={patients.filter((p) => Boolean(p.upcoming_appointment)).length}
          loading={isLoading}
          icon={Calendar}
          tone="safe"
          sublabel="Scheduled follow-ups"
        />
        <StatCard
          index={3}
          label="Active Cases"
          value={patients.filter((p) => p.status === "active").length}
          loading={isLoading}
          icon={Activity}
          tone="warning"
          sublabel={`${STATS[3]?.value ?? 0} open relationships`}
        />
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          size="sm"
          value={activeFilter}
          onChange={setActiveFilter}
          options={FILTERS.map((f) => ({ key: f.key, label: f.label }))}
        />

        {viewMode === "list" && (
          <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
            <div className="relative flex-1 sm:w-64">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--foreground-subtle)]" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, ABHA, condition..."
                className="w-full h-9 pl-8 pr-3 text-xs bg-[var(--surface)] border border-[var(--border)] rounded-xl text-[var(--foreground)] placeholder-[var(--foreground-subtle)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/30"
              />
            </div>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              aria-label="Sort patients"
              className="h-9 px-3 rounded-xl text-xs bg-[var(--surface)] border border-[var(--border)] text-[var(--foreground-muted)] focus:outline-none cursor-pointer"
            >
              <option value="risk">Sort: Risk Level</option>
              <option value="name">Sort: Name</option>
              <option value="lastVisit">Sort: Last Visit</option>
            </select>
          </div>
        )}
      </div>

      {/* Patient Directory Content */}
      {isLoading ? (
        <LoadingSkeletonGrid cards={0} rows={5} />
      ) : filteredPatients.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No patients match your criteria"
          description="Adjust risk filters or register a walk-in patient from Front Desk."
        />
      ) : viewMode === "table" ? (
        <DataTable
          columns={tableColumns}
          data={filteredPatients}
          searchPlaceholder="Filter patients by name, condition, ABHA..."
          onRowClick={(p) => setSelectedPatient(p)}
          pageSize={8}
        />
      ) : (
        <div className="space-y-2">
          {filteredPatients.map((patient, i) => (
            <PatientRow
              key={patient.id}
              patient={patient}
              index={i}
              onClick={() => setSelectedPatient(patient)}
            />
          ))}
        </div>
      )}

      {/* Patient Detail Drawer */}
      <AnimatePresence>
        {selectedPatient && (
          <PatientDetail
            patient={selectedPatient}
            onClose={() => setSelectedPatient(null)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
