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
    <div className="p-6 space-y-6 max-w-4xl mx-auto">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[var(--foreground)]">
            Welcome, {user.name.split(" ")[0]}
          </h1>
          <p className="text-sm text-[var(--foreground-muted)] mt-0.5">
            Your health summary, approved records, and medication continuity
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => void loadData()} className="gap-1.5 text-xs">
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </Button>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-500/30 bg-red-500/10 flex items-center justify-between text-xs text-red-300">
          <span>{error}</span>
          <Button size="sm" variant="outline" onClick={() => void loadData()}>Retry</Button>
        </div>
      )}

      {/* Continuity & Adherence Card */}
      <Card className="border-blue-500/30 bg-gradient-to-br from-blue-500/10 to-transparent">
        <CardContent className="p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs text-[var(--foreground-subtle)]">Medication Adherence</p>
              <p className="text-4xl font-bold text-blue-400 mt-1">
                {isLoading ? "—" : adherenceScore !== null ? `${adherenceScore}%` : "—"}
              </p>
              <p className="text-xs text-[var(--foreground-muted)] mt-1">
                {visits.length} approved visit{visits.length === 1 ? "" : "s"} · {meds.length} active medication{meds.length === 1 ? "" : "s"}
              </p>
            </div>
            <div className="text-right">
              <div className="flex items-center gap-1.5 text-xs text-green-400 justify-end">
                <TrendingUp className="w-3.5 h-3.5" />
                Live Continuity Sync
              </div>
              <p className="text-[10px] text-[var(--foreground-subtle)] mt-1">
                {visits[0]?.date ? `Last visit ${visits[0].date}` : "No visits yet"}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Recent consultations */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-blue-400" />
              Recent Consultations
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {isLoading ? (
              <div className="py-8 flex items-center justify-center text-xs text-[var(--foreground-subtle)] gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading consultations...
              </div>
            ) : visits.length === 0 ? (
              <p className="text-xs text-[var(--foreground-subtle)] py-6 text-center">
                No completed consultations recorded yet.
              </p>
            ) : (
              visits.map((c, i) => (
                <Link key={c.id} href={`/consultations?id=${encodeURIComponent(c.id)}`}>
                  <motion.div
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: i * 0.05 }}
                    className="flex items-center gap-3 p-2.5 rounded-lg hover:bg-[var(--surface-elevated)] transition-colors cursor-pointer group"
                  >
                    <div className="w-8 h-8 rounded-lg bg-blue-500/10 flex items-center justify-center shrink-0">
                      <HeartPulse className="w-3.5 h-3.5 text-blue-400" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium text-[var(--foreground)] truncate">{c.diagnosis}</p>
                      <p className="text-[10px] text-[var(--foreground-subtle)]">{c.doctor} · {c.date}</p>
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
              <Pill className="w-4 h-4 text-green-400" />
              Active Medications
              <Badge variant="secondary" className="ml-auto text-[9px]">{meds.length} active</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {isLoading ? (
              <div className="py-8 flex items-center justify-center text-xs text-[var(--foreground-subtle)] gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading medications...
              </div>
            ) : meds.length === 0 ? (
              <p className="text-xs text-[var(--foreground-subtle)] py-6 text-center">
                No active prescriptions found.
              </p>
            ) : (
              meds.map((med, i) => (
                <div key={i} className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-medium text-[var(--foreground)]">{med.name}</p>
                    <span className="text-[10px] text-[var(--foreground-subtle)]">{med.adherence}%</span>
                  </div>
                  <Progress
                    value={med.adherence}
                    className="h-1"
                    indicatorClassName={med.adherence >= 90 ? "bg-green-500" : "bg-amber-500"}
                  />
                  <p className="text-[10px] text-[var(--foreground-subtle)]">{med.frequency}</p>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* Quick actions */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Star className="w-4 h-4 text-amber-400" />
              Quick Actions
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-2">
            {[
              { label: "AI Health Assistant", icon: MessageSquare, href: "/patient/chat", color: "text-blue-400 bg-blue-500/10" },
              { label: "Appointments & Queue", icon: Calendar, href: "/patient/appointments", color: "text-green-400 bg-green-500/10" },
              { label: "My Reports & Docs", icon: FileText, href: "/patient/reports", color: "text-purple-400 bg-purple-500/10" },
              { label: "Rx & Jan Aushadhi", icon: Shield, href: "/patient/prescriptions", color: "text-amber-400 bg-amber-500/10" },
            ].map((action) => {
              const Icon = action.icon;
              return (
                <Link key={action.label} href={action.href}>
                  <div className="flex items-center gap-2 p-3 rounded-lg border border-[var(--border)] hover:border-[var(--border)]/80 transition-colors cursor-pointer">
                    <div className={`flex items-center justify-center w-7 h-7 rounded-md ${action.color}`}>
                      <Icon className="w-3.5 h-3.5" />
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
                <div key={i} className="flex items-center justify-between text-xs p-2 rounded-lg bg-[var(--surface)] border border-[var(--border-subtle)]">
                  <span className="text-[var(--foreground)] font-medium">{m.name}</span>
                  <span className="text-[10px] text-[var(--foreground-subtle)]">{m.frequency}</span>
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
