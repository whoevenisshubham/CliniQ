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
import { StatCard } from "@/components/ui/stat-card";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, ErrorState, LoadingSkeletonGrid } from "@/components/ui/state-panels";
import { TriagePanel } from "@/components/doctor/TriagePanel";
import { PatientDigitalTwin } from "@/components/shared/PatientDigitalTwin";
import { FlashbackCard, type FlashbackVisit } from "@/components/doctor/FlashbackCard";
import { ProtocolCreditBadge, GlobalRepositoryModal, useProtocolCredits } from "@/components/doctor/ProtocolCreditBadge";
import { useClinicRealtime } from "@/hooks/useClinicRealtime";
import { formatCurrency, formatDate, cn } from "@/lib/utils";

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

  const loadOverview = useCallback(async (ctx?: { signal?: AbortSignal }) => {
    setError(null);
    try {
      const res = await fetch("/api/doctor/overview", {
        cache: "no-store",
        signal: ctx?.signal,
      });
      if (!res.ok) {
        setError(`Failed to load overview (HTTP ${res.status})`);
        return { ok: false as const, status: res.status };
      }
      const data = (await res.json()) as OverviewResponse;
      setOverview(data);
      return { ok: true as const, status: res.status };
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return { ok: false as const };
      }
      setError(err instanceof Error ? err.message : "Could not load doctor overview.");
      return { ok: false as const };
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
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto">
      <GlobalRepositoryModal
        isOpen={showRepoModal}
        onClose={() => setShowRepoModal(false)}
        onContribute={(points, description) => {
          addCredits(points, description);
          setShowRepoModal(false);
        }}
      />

      <PageHeader
        eyebrow="Physician Command Center"
        title={`${clockLabel.greeting}, Dr. ${user.name.replace(/^Dr\.\s*/i, "").split(" ")[0]}`}
        description={`${clockLabel.dateStr ? `${clockLabel.dateStr} · ` : ""}${queueItems.filter((q) => q.status === "waiting").length} patients waiting in clinic queue`}
        liveBadge={
          realtimeMode === "broadcast" ? (
            <Badge variant="success" className="text-[10px] gap-1">
              <Radio className="w-2.5 h-2.5 animate-pulse" />
              Live (Realtime)
            </Badge>
          ) : realtimeMode === "polling" ? (
            <Badge variant="secondary" className="text-[10px] gap-1">
              Synced (Polling)
            </Badge>
          ) : realtimeMode === "auth_required" ? (
            <Badge variant="destructive" className="text-[10px] gap-1">
              Sync paused (Sign in required)
            </Badge>
          ) : undefined
        }
        actions={
          <>
            <div title="Synthetic demo protocol credits">
              <ProtocolCreditBadge credits={credits} compact />
            </div>

            <button
              type="button"
              onClick={() => setShowRepoModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 h-9 rounded-lg border border-violet-500/30 bg-violet-500/10 hover:bg-violet-500/15 transition-colors text-xs font-medium text-violet-700 dark:text-violet-300"
            >
              <Globe className="w-3.5 h-3.5" />
              Repository (Synthetic)
            </button>

            <Link href="/doctor/emr">
              <Button variant="outline" size="sm" className="gap-1.5 h-9">
                <FileText className="w-3.5 h-3.5" />
                All Records
              </Button>
            </Link>
            <Link href="/consultations">
              <Button size="sm" className="gap-1.5 h-9">
                <Plus className="w-3.5 h-3.5" />
                Open Consultation
              </Button>
            </Link>
          </>
        }
      />

      {error && <ErrorState message={error} onRetry={() => void loadOverview()} />}

      {/* ─── 5-Second Pre-Visit Chart Brief ─────────────────────── */}
      {overview?.morningBrief && (
        <div className="gradient-border rounded-2xl p-4 sm:p-5 shadow-[var(--shadow-sm)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold uppercase tracking-wider text-[var(--primary)]">
                <Sparkles className="w-3 h-3" /> 5-Second Pre-Visit Chart Brief
              </span>
              <span className="text-xs font-bold text-[var(--foreground)]">
                {overview.morningBrief.patientName}
                {overview.morningBrief.patientAge ? ` (${overview.morningBrief.patientAge}y)` : ""}
              </span>
              {overview.morningBrief.allergies.length > 0 && (
                <Badge variant="destructive" className="text-[10px]">
                  Allergy: {overview.morningBrief.allergies.join(", ")}
                </Badge>
              )}
            </div>
            <p className="text-xs text-[var(--foreground-muted)] leading-relaxed">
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
          <Link href="/consultations" className="shrink-0">
            <Button size="sm" className="gap-1.5 h-9 w-full sm:w-auto">
              <Stethoscope className="w-3.5 h-3.5" />
              Open Next Consultation
            </Button>
          </Link>
        </div>
      )}

      {/* ─── Precision KPI Grid ──────────────────────────────────── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          index={0}
          label="Today's Patients"
          value={kpis.todayPatients}
          loading={isLoading}
          icon={Users}
          tone="primary"
          sublabel={`${queueItems.filter((q) => q.status === "waiting").length} waiting in queue`}
        />
        <StatCard
          index={1}
          label="Consultations Done"
          value={kpis.consultationsDone}
          loading={isLoading}
          icon={CheckCircle2}
          tone="safe"
          sublabel={`${kpis.activeConsultations} active right now`}
        />
        <StatCard
          index={2}
          label="Open Safety Alerts"
          value={kpis.openSafetyAlerts}
          loading={isLoading}
          icon={Shield}
          tone={kpis.openSafetyAlerts > 0 ? "critical" : "safe"}
          sublabel={kpis.openSafetyAlerts > 0 ? "Requires clinician review" : "All clear"}
        />
        <StatCard
          index={3}
          label="Revenue Today"
          value={Math.round(kpis.revenueToday)}
          formatNumber={formatCurrency}
          loading={isLoading}
          icon={CreditCard}
          tone="warning"
          sublabel="Synced from billing drafts"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* ─── Today's queue ─────────────────────────────────────── */}
        <div className="lg:col-span-2 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[var(--foreground)]">Today&apos;s Live Queue</h2>
              <p className="text-[11px] text-[var(--foreground-muted)]">
                Synchronized in real time with Receptionist intake &amp; triage
              </p>
            </div>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--foreground-subtle)]" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter queue..."
                aria-label="Filter today's queue"
                className="pl-8 pr-3 py-1.5 h-9 text-xs bg-[var(--surface)] border border-[var(--border)] rounded-xl text-[var(--foreground)] placeholder-[var(--foreground-subtle)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/30 focus:border-[var(--primary)] w-52"
              />
            </div>
          </div>

          {isLoading ? (
            <LoadingSkeletonGrid cards={0} rows={4} />
          ) : filteredQueue.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No patients in today's queue"
              description="New check-ins from Receptionist appear here automatically without page refresh."
              action={
                <Link href="/doctor/patients">
                  <Button size="sm" variant="outline">
                    Browse Patient Registry
                  </Button>
                </Link>
              }
            />
          ) : (
            <div className="space-y-2">
              {filteredQueue.map((item) => {
                const isUrgent = item.priority === "emergency" || item.priority === "urgent";
                return (
                  <div
                    key={item.id}
                    className={cn(
                      "flex flex-wrap sm:flex-nowrap items-center gap-3.5 p-3.5 rounded-2xl border bg-[var(--surface)] shadow-[var(--shadow-xs)] transition-all duration-150",
                      item.status === "completed"
                        ? "border-[var(--border-subtle)] opacity-65"
                        : isUrgent
                        ? "border-[var(--critical-border)] bg-[var(--critical-bg)]/60"
                        : "border-[var(--border)] hover:border-[var(--primary)]/40 hover:shadow-[var(--shadow-sm)]"
                    )}
                  >
                    <div
                      className={cn(
                        "flex items-center justify-center w-10 h-10 rounded-xl text-xs font-mono font-bold shrink-0",
                        isUrgent
                          ? "bg-[var(--critical-bg)] text-[var(--critical)] border border-[var(--critical-border)]"
                          : "bg-[var(--primary-soft)] text-[var(--primary)] border border-[var(--primary)]/20"
                      )}
                    >
                      {item.queue_number ? `#${item.queue_number}` : item.patient_name.charAt(0)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-[var(--foreground)] truncate">
                          {item.patient_name}
                        </p>
                        {item.age && (
                          <span className="text-[11px] font-mono text-[var(--foreground-subtle)]">
                            {item.age}{item.gender ?? ""}
                          </span>
                        )}
                        {isUrgent && (
                          <Badge variant="destructive" className="text-[10px]">
                            {item.priority}
                          </Badge>
                        )}
                        {item.status === "completed" && (
                          <Badge variant="success" className="text-[10px]">
                            Done
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-[var(--foreground-muted)] truncate mt-0.5">
                        {item.chief_complaint || "General OPD consultation"}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <Badge variant={item.status === "in-consultation" ? "default" : "secondary"} className="capitalize">
                        {item.status.replace(/-/g, " ")}
                      </Badge>
                    </div>
                    {item.status !== "completed" && (
                      <Button
                        size="sm"
                        disabled={startingId === item.id}
                        onClick={() => void handleStartConsultation(item)}
                        className="shrink-0"
                      >
                        {startingId === item.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Stethoscope className="w-3.5 h-3.5" />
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
