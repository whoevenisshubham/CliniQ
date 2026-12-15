"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity, Users, Shield, CreditCard, Stethoscope,
  CalendarDays, Clock, ChevronRight, TrendingUp, AlertTriangle,
  CheckCircle2, Plus, Search, FileText, Globe, Loader2, RefreshCw, Radio, Sparkles
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TriagePanel } from "@/components/doctor/TriagePanel";
import { PatientDigitalTwin } from "@/components/shared/PatientDigitalTwin";
import { FlashbackCard, type FlashbackVisit } from "@/components/doctor/FlashbackCard";
import { ProtocolCreditBadge, GlobalRepositoryModal, useProtocolCredits } from "@/components/doctor/ProtocolCreditBadge";
import { useClinicRealtime } from "@/hooks/useClinicRealtime";
import { formatDate, cn } from "@/lib/utils";

interface OverviewQueueItem {
  id: string;
  queue_number?: number;
  patient_ref?: string | null;
  patient_name: string;
  age?: number | null;
  gender?: string | null;
  chief_complaint?: string | null;
  status: string;
  priority?: string;
  consultation_ref?: string | null;
  created_at?: string;
}

interface OverviewSafetyAlert {
  id: string;
  title: string;
  severity: string;
  drug_a?: string | null;
  drug_b?: string | null;
  consultation_id?: string | null;
}

interface OverviewResponse {
  kpis: {
    todayPatients: number;
    consultationsDone: number;
    activeConsultations: number;
    openSafetyAlerts: number;
    revenueToday: number;
  };
  queue: OverviewQueueItem[];
  appointments: Array<{
    id: string;
    date: string;
    time?: string;
    type?: string;
    notes?: string;
    patients?: { id: string; name: string; dob?: string; gender?: string } | null;
  }>;
  safetyAlerts: OverviewSafetyAlert[];
  recentConsultations: Array<{
    id: string;
    patient_id: string;
    status: string;
    started_at: string;
    chief_complaint?: string | null;
    patients?: { id: string; name: string; dob?: string; gender?: string } | null;
    emr_versions?: Array<{
      id: string;
      reviewed_at: string;
      snapshot?: {
        chief_complaint?: string | null;
        symptoms?: string[];
        diagnosis?: string[];
        medications?: Array<{ name: string }>;
        clinical_summary?: string | null;
      };
    }>;
  }>;
  flashback?: {
    consultationId?: string;
    patientId?: string;
    patientName?: string;
    lastVisitAt?: string;
    reviewedAt?: string;
    chiefComplaint?: string | null;
    diagnoses?: string[];
    diagnosis?: string[];
    medications?: Array<string | { name?: string; dose?: string | null; dosage?: string | null }>;
    clinicalSummary?: string | null;
    summary?: string | null;
  } | null;
  morningBrief?: {
    patientId: string;
    patientName: string;
    patientAge: number | null;
    priority: string;
    queueReason: string | null;
    allergies: string[];
    chronicConditions: string[];
    adherencePct: number | null;
    documentCount: number;
    bpDelta: string | null;
    hba1cDelta: string | null;
    priorVisitCount: number;
  } | null;
}

interface DoctorDashboardClientProps {
  user: { id: string; name: string; email: string; role: string; workspaceId?: string | null };
}

export function DoctorDashboardClient({ user }: DoctorDashboardClientProps) {
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState("");
  const [showRepoModal, setShowRepoModal] = useState(false);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [startingId, setStartingId] = useState<string | null>(null);
  const { credits, addCredits } = useProtocolCredits();

  const loadOverview = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/doctor/overview", { cache: "no-store" });
      if (!res.ok) throw new Error(`Failed to load overview (HTTP ${res.status})`);
      const data = (await res.json()) as OverviewResponse;
      setOverview(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load doctor overview.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const { mode: realtimeMode } = useClinicRealtime({
    workspaceId: user.workspaceId ?? undefined,
    onRefresh: loadOverview,
  });

  const handleStartConsultation = async (item: OverviewQueueItem) => {
    if (item.consultation_ref) {
      router.push(`/consultations?id=${encodeURIComponent(item.consultation_ref)}`);
      return;
    }
    if (!item.patient_ref) {
      router.push(`/consultations?patient=${encodeURIComponent(item.patient_name)}`);
      return;
    }
    setStartingId(item.id);
    try {
      const res = await fetch("/api/consultations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patient_id: item.patient_ref,
          chief_complaint: item.chief_complaint || "",
          consultation_type: item.priority === "emergency" ? "emergency" : "general",
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { consultation?: { id: string } };
      const cid = json.consultation?.id;
      if (cid) {
        await fetch("/api/queue", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: item.id, status: "in-consultation", consultation_ref: cid }),
        }).catch(() => {});
        router.push(`/consultations?id=${encodeURIComponent(cid)}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start encounter.");
    } finally {
      setStartingId(null);
    }
  };

  const queueItems = overview?.queue ?? [];
  const filteredQueue = useMemo(
    () =>
      queueItems.filter(
        (q) =>
          q.patient_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
          (q.chief_complaint ?? "").toLowerCase().includes(searchQuery.toLowerCase())
      ),
    [queueItems, searchQuery]
  );

  const kpis = overview?.kpis ?? {
    todayPatients: 0,
    consultationsDone: 0,
    activeConsultations: 0,
    openSafetyAlerts: 0,
    revenueToday: 0,
  };

  const stats = [
    {
      label: "Today's Patients",
      value: String(kpis.todayPatients),
      icon: Users,
      delta: `${queueItems.filter((q) => q.status === "waiting").length} waiting in queue`,
      color: "text-blue-400",
      bg: "bg-blue-500/10",
    },
    {
      label: "Consultations Done",
      value: String(kpis.consultationsDone),
      icon: CheckCircle2,
      delta: `${kpis.activeConsultations} active right now`,
      color: "text-green-400",
      bg: "bg-green-500/10",
    },
    {
      label: "Open Safety Alerts",
      value: String(kpis.openSafetyAlerts),
      icon: Shield,
      delta: kpis.openSafetyAlerts > 0 ? "Requires clinical review" : "All clear",
      color: "text-red-400",
      bg: "bg-red-500/10",
    },
    {
      label: "Revenue Today",
      value: `₹${Math.round(kpis.revenueToday).toLocaleString("en-IN")}`,
      icon: CreditCard,
      delta: "Synced from billing drafts",
      color: "text-amber-400",
      bg: "bg-amber-500/10",
    },
  ];

  const flashbackVisit: FlashbackVisit | null = useMemo(() => {
    if (!overview?.flashback) return null;
    const fb = overview.flashback;
    const visitDate = fb.lastVisitAt ?? fb.reviewedAt;
    const summaryText = fb.clinicalSummary ?? fb.summary;
    const diags = fb.diagnoses ?? fb.diagnosis ?? [];
    const meds = (fb.medications ?? [])
      .map((m) =>
        typeof m === "string"
          ? m
          : [m?.name, m?.dose ?? m?.dosage].filter(Boolean).join(" ")
      )
      .filter(Boolean);
    return {
      date: visitDate ? new Date(visitDate).toLocaleDateString("en-IN") : "Recent",
      patientName: fb.patientName || "Patient",
      chiefComplaint: fb.chiefComplaint || "Follow-up visit",
      bullets: summaryText ? [String(summaryText)] : [],
      medications: meds,
      diagnosis: diags.map(String),
    };
  }, [overview?.flashback]);

  const primaryPatientId =
    queueItems[0]?.patient_ref ?? overview?.recentConsultations?.[0]?.patient_id ?? undefined;

  const [clockLabel, setClockLabel] = useState<{ greeting: string; dateStr: string }>({
    greeting: "Welcome",
    dateStr: "",
  });

  useEffect(() => {
    const now = new Date();
    const hour = now.getHours();
    setClockLabel({
      greeting: hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening",
      dateStr: formatDate(now),
    });
  }, []);

  return (
    <div className="p-6 space-y-6 max-w-6xl mx-auto">
      <GlobalRepositoryModal
        isOpen={showRepoModal}
        onClose={() => setShowRepoModal(false)}
        onContribute={(points, description) => {
          addCredits(points, description);
          setShowRepoModal(false);
        }}
      />

      {/* ─── Header ──────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold text-[var(--foreground)]">
              {clockLabel.greeting}, Dr. {user.name.replace(/^Dr\.\s*/i, "").split(" ")[0]}
            </h1>
            {realtimeMode !== "idle" && (
              <Badge variant="outline" className="text-[10px] gap-1 text-emerald-400 border-emerald-500/30">
                <Radio className="w-2.5 h-2.5 animate-pulse" />
                Live ({realtimeMode})
              </Badge>
            )}
          </div>
          <p className="text-sm text-[var(--foreground-muted)] mt-0.5 flex items-center gap-1.5">
            <CalendarDays className="w-3.5 h-3.5" />
            {clockLabel.dateStr ? `${clockLabel.dateStr} · ` : ""}
            {queueItems.filter((q) => q.status === "waiting").length} patients waiting
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div title="Synthetic demo protocol credits">
            <ProtocolCreditBadge credits={credits} compact />
          </div>

          <button
            onClick={() => setShowRepoModal(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-purple-500/30 bg-purple-500/10 hover:bg-purple-500/20 transition-colors text-xs font-medium text-purple-300"
          >
            <Globe className="w-3.5 h-3.5" />
            Repository (Synthetic)
          </button>

          <Link href="/doctor/emr">
            <Button variant="outline" size="sm" className="gap-1.5">
              <FileText className="w-3.5 h-3.5" />
              All Records
            </Button>
          </Link>
          <Link href="/consultations">
            <Button size="sm" className="gap-1.5">
              <Plus className="w-3.5 h-3.5" />
              Open Consultation
            </Button>
          </Link>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-500/30 bg-red-500/10 flex items-center justify-between gap-2 text-xs text-red-300">
          <span>{error}</span>
          <Button size="sm" variant="outline" onClick={() => void loadOverview()} className="gap-1 h-7">
            <RefreshCw className="w-3 h-3" /> Retry
          </Button>
        </div>
      )}

      {/* ─── 5-Second Pre-Visit Chart Brief ─────────────────────── */}
      {overview?.morningBrief && (
        <Card className="border-blue-500/25 bg-blue-500/5">
          <CardContent className="p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1.5 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-300">
                  <Sparkles className="w-3 h-3" /> 5-Second Pre-Visit Chart Brief
                </span>
                <span className="text-xs font-bold text-[var(--foreground)]">
                  {overview.morningBrief.patientName}
                  {overview.morningBrief.patientAge ? ` (${overview.morningBrief.patientAge}y)` : ""}
                </span>
                {overview.morningBrief.allergies.length > 0 && (
                  <Badge variant="destructive" className="text-[9px]">
                    Allergy: {overview.morningBrief.allergies.join(", ")}
                  </Badge>
                )}
              </div>
              <p className="text-xs text-[var(--foreground-muted)]">
                {[
                  overview.morningBrief.queueReason ? `Intake: ${overview.morningBrief.queueReason}` : null,
                  overview.morningBrief.bpDelta ? `BP trend ${overview.morningBrief.bpDelta}` : null,
                  overview.morningBrief.hba1cDelta ? `HbA1c ${overview.morningBrief.hba1cDelta}` : null,
                  overview.morningBrief.adherencePct !== null ? `Rx adherence ${overview.morningBrief.adherencePct}%` : null,
                  `${overview.morningBrief.documentCount} lab doc(s) indexed`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <Link
              href="/consultations"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-3.5 py-2 text-xs font-semibold text-[var(--primary-foreground)] transition-colors shrink-0"
            >
              <Stethoscope className="w-3.5 h-3.5" />
              Open Next Consultation
            </Link>
          </CardContent>
        </Card>
      )}

      {/* ─── Stats grid ──────────────────────────────────────────── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {stats.map((stat, i) => {
          const Icon = stat.icon;
          return (
            <motion.div
              key={stat.label}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.05 }}
            >
              <Card className="border-[var(--border)]">
                <CardContent className="p-4">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-xs text-[var(--foreground-subtle)]">{stat.label}</p>
                      <p className="text-2xl font-bold text-[var(--foreground)] mt-0.5">
                        {isLoading ? "—" : stat.value}
                      </p>
                      <p className="text-[10px] text-[var(--foreground-subtle)] mt-1">{stat.delta}</p>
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

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* ─── Today's queue ─────────────────────────────────────── */}
        <div className="lg:col-span-2 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[var(--foreground)]">Today&apos;s Live Queue</h2>
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3 h-3 text-[var(--foreground-subtle)]" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search queue..."
                className="pl-7 pr-3 py-1.5 text-xs bg-[var(--surface)] border border-[var(--border)] rounded-lg text-[var(--foreground)] placeholder-[var(--foreground-subtle)] focus:outline-none focus:border-blue-500 w-48"
              />
            </div>
          </div>

          {isLoading ? (
            <div className="flex items-center justify-center py-12 text-xs text-[var(--foreground-subtle)] gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading live queue...
            </div>
          ) : filteredQueue.length === 0 ? (
            <Card className="border-[var(--border)] p-8 text-center space-y-2">
              <Users className="w-6 h-6 text-[var(--foreground-subtle)] mx-auto" />
              <p className="text-xs font-medium text-[var(--foreground)]">No patients in today&apos;s queue</p>
              <p className="text-[11px] text-[var(--foreground-subtle)]">
                New check-ins from Receptionist appear here automatically.
              </p>
              <Link href="/doctor/patients">
                <Button size="sm" variant="outline" className="mt-2">
                  Browse Patients
                </Button>
              </Link>
            </Card>
          ) : (
            <div className="space-y-1.5">
              {filteredQueue.map((item) => {
                const isUrgent = item.priority === "emergency" || item.priority === "urgent";
                return (
                  <div
                    key={item.id}
                    className={cn(
                      "flex items-center gap-4 p-3.5 rounded-lg border transition-colors group",
                      item.status === "completed"
                        ? "border-[var(--border-subtle)] opacity-60"
                        : isUrgent
                        ? "border-red-500/25 bg-red-500/5 hover:bg-red-500/10"
                        : "border-[var(--border)] hover:bg-[var(--surface-elevated)]"
                    )}
                  >
                    <div
                      className={cn(
                        "flex items-center justify-center w-9 h-9 rounded-full text-xs font-semibold shrink-0",
                        isUrgent ? "bg-red-500/20 text-red-400" : "bg-blue-500/20 text-blue-400"
                      )}
                    >
                      {item.queue_number ? `#${item.queue_number}` : item.patient_name.charAt(0)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-medium text-[var(--foreground)] truncate">
                          {item.patient_name}
                        </p>
                        {item.age && (
                          <span className="text-[10px] text-[var(--foreground-subtle)]">
                            {item.age}{item.gender ?? ""}
                          </span>
                        )}
                        {isUrgent && (
                          <Badge variant="destructive" className="text-[9px] py-0 px-1.5 h-3.5">
                            {item.priority}
                          </Badge>
                        )}
                        {item.status === "completed" && (
                          <Badge variant="success" className="text-[9px] py-0 px-1.5 h-3.5">
                            Done
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-[var(--foreground-muted)] truncate mt-0.5">
                        {item.chief_complaint || "General OPD consultation"}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-[11px] font-medium text-[var(--foreground-muted)] capitalize">
                        {item.status}
                      </p>
                    </div>
                    {item.status !== "completed" && (
                      <Button
                        size="sm"
                        disabled={startingId === item.id}
                        onClick={() => void handleStartConsultation(item)}
                        className="shrink-0"
                      >
                        {startingId === item.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Stethoscope className="w-3 h-3" />
                        )}
                        {item.consultation_ref ? "Resume" : "Start"}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* ─── Right panel ───────────────────────────────────────── */}
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-red-400" />
                Active Alerts
                <Badge variant="destructive" className="ml-auto text-[9px]">
                  {overview?.safetyAlerts?.length ?? 0}
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {!overview?.safetyAlerts?.length ? (
                <p className="text-xs text-[var(--foreground-subtle)]">No unacknowledged safety alerts.</p>
              ) : (
                overview.safetyAlerts.slice(0, 4).map((alert) => (
                  <div
                    key={alert.id}
                    className={cn(
                      "flex items-start gap-2 p-2 rounded-lg text-xs border",
                      alert.severity === "critical"
                        ? "bg-red-500/10 border-red-500/20"
                        : "bg-amber-500/10 border-amber-500/20"
                    )}
                  >
                    <AlertTriangle
                      className={cn(
                        "w-3 h-3 mt-0.5 shrink-0",
                        alert.severity === "critical" ? "text-red-400" : "text-amber-400"
                      )}
                    />
                    <div className="min-w-0">
                      <p className="font-medium text-[var(--foreground)] truncate">{alert.title}</p>
                      <p className="text-[10px] text-[var(--foreground-subtle)]">
                        {[alert.drug_a, alert.drug_b].filter(Boolean).join(" + ") || alert.severity}
                      </p>
                    </div>
                  </div>
                ))
              )}
              <Link href="/doctor/alerts">
                <Button variant="ghost" size="sm" className="w-full text-xs mt-1 gap-1">
                  View All <ChevronRight className="w-3 h-3" />
                </Button>
              </Link>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-green-400" />
                Recent Activity
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {[
                { label: "Total Encounters", value: String(overview?.recentConsultations?.length ?? 0), icon: Stethoscope },
                { label: "Completed Today", value: String(kpis.consultationsDone), icon: CheckCircle2 },
                { label: "Upcoming Bookings", value: String(overview?.appointments?.length ?? 0), icon: Clock },
                { label: "Realtime Sync", value: realtimeMode.toUpperCase(), icon: Activity },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div key={item.label} className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Icon className="w-3.5 h-3.5 text-[var(--foreground-subtle)]" />
                      <span className="text-xs text-[var(--foreground-muted)]">{item.label}</span>
                    </div>
                    <span className="text-xs font-semibold text-[var(--foreground)]">{item.value}</span>
                  </div>
                );
              })}
            </CardContent>
          </Card>

          <FlashbackCard
            patientName={flashbackVisit?.patientName}
            visitData={flashbackVisit}
          />
          <TriagePanel />
        </div>
      </div>

      <PatientDigitalTwin
        patientId={primaryPatientId}
        patientName={queueItems[0]?.patient_name || overview?.recentConsultations?.[0]?.patients?.name || "Patient"}
      />
    </div>
  );
}
