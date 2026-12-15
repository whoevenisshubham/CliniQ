"use client";

import React, { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  HeartPulse, FileText, Pill, MessageSquare, Calendar,
  TrendingUp, Shield, Clock, ChevronRight, Star, Loader2, RefreshCw
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { EmptyState, ErrorState, LoadingSkeletonGrid } from "@/components/ui/state-panels";
import { PatientDigitalTwin } from "@/components/shared/PatientDigitalTwin";
import Link from "next/link";

interface PatientDashboardClientProps {
  user: { id: string; name: string; email: string; role: string };
}

interface RecentVisitItem {
  id: string;
  date: string;
  doctor: string;
  diagnosis: string;
  status: string;
}

interface ActiveMedItem {
  name: string;
  frequency: string;
  adherence: number;
  refillDays: number | null;
}

export function PatientDashboardClient({ user }: PatientDashboardClientProps) {
  const [visits, setVisits] = useState<RecentVisitItem[]>([]);
  const [meds, setMeds] = useState<ActiveMedItem[]>([]);
  const [adherenceScore, setAdherenceScore] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [consultRes, rxRes, contRes] = await Promise.all([
        fetch(`/api/patients/${encodeURIComponent(user.id)}/consultations`, { cache: "no-store" }),
        fetch(`/api/patients/${encodeURIComponent(user.id)}/prescriptions`, { cache: "no-store" }),
        fetch("/api/continuity", { cache: "no-store" }).catch(() => null),
      ]);

      if (!consultRes.ok && !rxRes.ok) {
        throw new Error("Could not load patient health overview.");
      }

      if (consultRes.ok) {
        const cJson = (await consultRes.json()) as {
          consultations?: Array<{
            id: string;
            started_at: string;
            status: string;
            chief_complaint?: string | null;
            doctor?: { name?: string } | null;
            emr_versions?: Array<{ snapshot?: { diagnosis?: string[]; chief_complaint?: string | null } }>;
          }>;
        };
        const mappedVisits: RecentVisitItem[] = (cJson.consultations ?? []).slice(0, 5).map((c) => {
          const snap = c.emr_versions?.[0]?.snapshot;
          const diag =
            snap?.diagnosis?.[0] ||
            snap?.chief_complaint ||
            c.chief_complaint ||
            "OPD Consultation";
          return {
            id: c.id,
            date: new Date(c.started_at).toLocaleDateString("en-IN", {
              month: "short",
              day: "numeric",
              year: "numeric",
            }),
            doctor: c.doctor?.name ?? "Treating Doctor",
            diagnosis: diag,
            status: c.status,
          };
        });
        setVisits(mappedVisits);
      }

      let computedAdherence = 100;
      if (contRes && contRes.ok) {
        const contJson = (await contRes.json()) as {
          adherenceRate?: number;
          adherence_rate?: number;
        };
        if (typeof contJson.adherenceRate === "number") computedAdherence = Math.round(contJson.adherenceRate);
        else if (typeof contJson.adherence_rate === "number") computedAdherence = Math.round(contJson.adherence_rate);
      }

      if (rxRes.ok) {
        const rxJson = (await rxRes.json()) as {
          prescriptions?: Array<{
            id: string;
            medication_name: string;
            frequency?: string | null;
            status?: string | null;
          }>;
        };
        const activeList = (rxJson.prescriptions ?? []).filter((r) => (r.status ?? "active") === "active");
        setMeds(
          activeList.slice(0, 5).map((r) => ({
            name: r.medication_name,
            frequency: r.frequency || "As prescribed",
            adherence: computedAdherence,
            refillDays: null,
          }))
        );
        setAdherenceScore(activeList.length > 0 ? computedAdherence : null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load patient dashboard.");
    } finally {
      setIsLoading(false);
    }
  }, [user.id]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-6xl mx-auto">
      <PageHeader
        eyebrow="Patient Health Portal"
        title={`Welcome, ${user.name.split(" ")[0]}`}
        description="Your longitudinal health twin, approved visit records, and medication continuity"
        actions={
          <>
            <Link href="/patient/chat">
              <Button size="sm" className="gap-1.5 h-9 text-xs">
                <MessageSquare className="w-3.5 h-3.5" />
                Ask AI Health Assistant
              </Button>
            </Link>
            <Button variant="outline" size="sm" onClick={() => void loadData()} className="gap-1.5 h-9 text-xs">
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </Button>
          </>
        }
      />

      {error && <ErrorState message={error} onRetry={() => void loadData()} />}

      {/* Patient KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          index={0}
          label="Medication Adherence"
          value={adherenceScore !== null ? `${adherenceScore}%` : "—"}
          loading={isLoading}
          icon={TrendingUp}
          tone="safe"
          sublabel="Live continuity streak"
        />
        <StatCard
          index={1}
          label="Approved Visits"
          value={visits.length}
          loading={isLoading}
          icon={FileText}
          tone="primary"
          sublabel={visits[0]?.date ? `Last visit ${visits[0].date}` : "No visits yet"}
        />
        <StatCard
          index={2}
          label="Active Medications"
          value={meds.length}
          loading={isLoading}
          icon={Pill}
          tone="info"
          sublabel="Synced prescriptions"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Recent consultations */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-[var(--primary)]" />
              Recent Consultations
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {isLoading ? (
              <LoadingSkeletonGrid cards={0} rows={3} />
            ) : visits.length === 0 ? (
              <EmptyState
                icon={FileText}
                title="No completed consultations yet"
                description="Approved visit summaries appear here automatically after clinician sign-off."
              />
            ) : (
              visits.map((c, i) => (
                <Link key={c.id} href={`/consultations?id=${encodeURIComponent(c.id)}`}>
                  <motion.div
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: i * 0.05 }}
                    className="flex items-center gap-3 p-2.5 rounded-xl hover:bg-[var(--surface-elevated)] transition-colors cursor-pointer group"
                  >
                    <div className="w-8 h-8 rounded-xl bg-[var(--primary-soft)] flex items-center justify-center shrink-0">
                      <HeartPulse className="w-3.5 h-3.5 text-[var(--primary)]" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-semibold text-[var(--foreground)] truncate">{c.diagnosis}</p>
                      <p className="text-[11px] text-[var(--foreground-subtle)]">{c.doctor} · {c.date}</p>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-[var(--foreground-subtle)] opacity-0 group-hover:opacity-100 transition-opacity" />
                  </motion.div>
                </Link>
              ))
            )}
            <Link href="/patient/reports">
              <Button variant="ghost" size="sm" className="w-full text-xs mt-1 gap-1">
                View All Reports <ChevronRight className="w-3 h-3" />
              </Button>
            </Link>
          </CardContent>
        </Card>

        {/* Active medications */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Pill className="w-4 h-4 text-[var(--safe)]" />
              Active Medications
              <Badge variant="secondary" className="ml-auto text-[10px]">{meds.length} active</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {isLoading ? (
              <LoadingSkeletonGrid cards={0} rows={3} />
            ) : meds.length === 0 ? (
              <EmptyState
                icon={Pill}
                title="No active prescriptions"
                description="Current prescriptions and refill schedules will show up here."
              />
            ) : (
              meds.map((med, i) => (
                <div key={i} className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-[var(--foreground)]">{med.name}</p>
                    <span className="text-[11px] font-mono tabular-clinical text-[var(--foreground-subtle)]">{med.adherence}%</span>
                  </div>
                  <Progress
                    value={med.adherence}
                    className="h-1.5"
                    indicatorClassName={med.adherence >= 90 ? "bg-[var(--safe)]" : "bg-[var(--warning)]"}
                  />
                  <p className="text-[11px] text-[var(--foreground-subtle)]">{med.frequency}</p>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* Quick actions */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Star className="w-4 h-4 text-[var(--warning)]" />
              Quick Actions
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {[
              { label: "AI Health Assistant", icon: MessageSquare, href: "/patient/chat", tone: "text-[var(--primary)] bg-[var(--primary-soft)]" },
              { label: "Appointments & Queue", icon: Calendar, href: "/patient/appointments", tone: "text-[var(--safe)] bg-[var(--safe-bg)]" },
              { label: "My Reports & Docs", icon: FileText, href: "/patient/reports", tone: "text-violet-600 dark:text-violet-300 bg-violet-500/10" },
              { label: "Rx & Jan Aushadhi", icon: Shield, href: "/patient/prescriptions", tone: "text-[var(--warning)] bg-[var(--warning-bg)]" },
            ].map((action) => {
              const Icon = action.icon;
              return (
                <Link key={action.label} href={action.href}>
                  <div className="flex items-center gap-2.5 p-3 rounded-xl border border-[var(--border)] bg-[var(--background)] hover:border-[var(--primary)]/45 hover:bg-[var(--surface-elevated)] transition-all cursor-pointer">
                    <div className={`flex items-center justify-center w-8 h-8 rounded-lg ${action.tone}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <span className="text-xs font-medium text-[var(--foreground)]">{action.label}</span>
                  </div>
                </Link>
              );
            })}
          </CardContent>
        </Card>

        {/* Upcoming reminders */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-[var(--foreground-subtle)]" />
              Care Continuity
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {meds.length === 0 ? (
              <p className="text-xs text-[var(--foreground-subtle)] py-4">
                Medication reminders will appear once prescriptions are issued.
              </p>
            ) : (
              meds.slice(0, 4).map((m, i) => (
                <div key={i} className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-[var(--background)] border border-[var(--border-subtle)]">
                  <span className="text-[var(--foreground)] font-medium">{m.name}</span>
                  <span className="text-[11px] font-mono text-[var(--foreground-subtle)]">{m.frequency}</span>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      <PatientDigitalTwin patientId={user.id} patientName={user.name} />
    </div>
  );
}
