"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Calendar,
  ExternalLink,
  FileText,
  GitBranch,
  HeartPulse,
  Loader2,
  Pill,
  RefreshCw,
} from "lucide-react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FlashbackCard, type FlashbackVisit } from "@/components/doctor/FlashbackCard";
import { FamilyHealthGraph } from "@/components/doctor/FamilyHealthGraph";
import { cn } from "@/lib/utils";

type RangeFilter = "3M" | "6M" | "1Y" | "All";
type TwinTab = "timeline" | "vitals" | "family";

interface ApprovedVisitNode {
  consultationId: string;
  versionId?: string;
  dateIso: string;
  dateLabel: string;
  doctorName: string;
  chiefComplaint: string;
  diagnoses: string[];
  medications: string[];
  summary: string;
  vitals: Record<string, number>;
}

interface PatientDigitalTwinProps {
  patientId?: string;
  patientName?: string;
  className?: string;
}

export function PatientDigitalTwin({
  patientId,
  patientName = "Patient",
  className,
}: PatientDigitalTwinProps) {
  const [activeTab, setActiveTab] = useState<TwinTab>("timeline");
  const [range, setRange] = useState<RangeFilter>("1Y");
  const [visits, setVisits] = useState<ApprovedVisitNode[]>([]);
  const [rxCount, setRxCount] = useState<number>(0);
  const [docCount, setDocCount] = useState<number>(0);
  const [selectedVisitId, setSelectedVisitId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadTwin = useCallback(async () => {
    if (!patientId) return;
    setIsLoading(true);
    setError(null);
    try {
      const [cRes, rxRes, docRes] = await Promise.all([
        fetch(`/api/patients/${encodeURIComponent(patientId)}/consultations`, { cache: "no-store" }),
        fetch(`/api/patients/${encodeURIComponent(patientId)}/prescriptions`, { cache: "no-store" }).catch(() => null),
        fetch("/api/documents", { cache: "no-store" }).catch(() => null),
      ]);

      if (!cRes.ok) throw new Error(`HTTP ${cRes.status}`);
      const cJson = (await cRes.json()) as {
        consultations?: Array<{
          id: string;
          started_at: string;
          chief_complaint?: string | null;
          doctor?: { name?: string } | null;
          emr_versions?: Array<{
            id: string;
            reviewed_at?: string;
            snapshot?: {
              chief_complaint?: string | null;
              diagnosis?: string[];
              medications?: Array<{ name: string; dose?: string | null }>;
              vitals?: Array<{ name: string; value: number | null }>;
              clinical_summary?: string | null;
            };
          }>;
        }>;
      };

      const parsedVisits: ApprovedVisitNode[] = (cJson.consultations ?? []).map((c) => {
        const ver = Array.isArray(c.emr_versions) && c.emr_versions.length > 0 ? c.emr_versions[0] : null;
        const snap = ver?.snapshot;
        const dateIso = ver?.reviewed_at ?? c.started_at ?? new Date().toISOString();
        const vitalsMap: Record<string, number> = {};
        if (Array.isArray(snap?.vitals)) {
          for (const v of snap.vitals) {
            if (typeof v.value === "number") vitalsMap[v.name] = v.value;
          }
        }
        return {
          consultationId: c.id,
          versionId: ver?.id,
          dateIso,
          dateLabel: new Date(dateIso).toLocaleDateString("en-IN", {
            month: "short",
            day: "numeric",
            year: "2-digit",
          }),
          doctorName: c.doctor?.name ?? "Physician",
          chiefComplaint: snap?.chief_complaint || c.chief_complaint || "OPD Consultation",
          diagnoses: snap?.diagnosis ?? [],
          medications: (snap?.medications ?? []).map((m) =>
            [m.name, m.dose].filter(Boolean).join(" ")
          ),
          summary: snap?.clinical_summary ?? "",
          vitals: vitalsMap,
        };
      });

      setVisits(parsedVisits);
      if (parsedVisits.length > 0) setSelectedVisitId(parsedVisits[0].consultationId);

      if (rxRes && rxRes.ok) {
        const rxJson = (await rxRes.json()) as { prescriptions?: unknown[] };
        setRxCount((rxJson.prescriptions ?? []).length);
      }
      if (docRes && docRes.ok) {
        const dJson = (await docRes.json()) as { data?: { documents?: unknown[] }; documents?: unknown[] };
        setDocCount((dJson.data?.documents ?? dJson.documents ?? []).length);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load longitudinal twin.");
    } finally {
      setIsLoading(false);
    }
  }, [patientId]);

  useEffect(() => {
    void loadTwin();
  }, [loadTwin]);

  const filteredVisits = useMemo(() => {
    if (range === "All") return visits;
    const months = range === "3M" ? 3 : range === "6M" ? 6 : 12;
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - months);
    return visits.filter((v) => new Date(v.dateIso).getTime() >= cutoff.getTime());
  }, [visits, range]);

  const chartData = useMemo(
    () =>
      [...filteredVisits]
        .reverse()
        .map((v) => ({
          date: v.dateLabel,
          bp_systolic: v.vitals.bp_systolic ?? null,
          bp_diastolic: v.vitals.bp_diastolic ?? null,
          glucose: v.vitals.glucose ?? null,
          hba1c: v.vitals.hba1c ?? null,
          spo2: v.vitals.spo2 ?? null,
        }))
        .filter(
          (pt) =>
            pt.bp_systolic !== null ||
            pt.bp_diastolic !== null ||
            pt.glucose !== null ||
            pt.hba1c !== null ||
            pt.spo2 !== null
        ),
    [filteredVisits]
  );

  const selectedVisit = useMemo(
    () => filteredVisits.find((v) => v.consultationId === selectedVisitId) ?? filteredVisits[0] ?? null,
    [filteredVisits, selectedVisitId]
  );

  const flashbackData: FlashbackVisit | null = selectedVisit
    ? {
        date: selectedVisit.dateLabel,
        patientName,
        chiefComplaint: selectedVisit.chiefComplaint,
        bullets: selectedVisit.summary ? [selectedVisit.summary] : [],
        medications: selectedVisit.medications,
        diagnosis: selectedVisit.diagnoses,
      }
    : null;

  if (!patientId) {
    return (
      <Card className={cn("border-[var(--border)]", className)}>
        <CardContent className="p-6 text-center text-xs text-[var(--foreground-subtle)]">
          Select a patient to inspect their longitudinal Patient Digital Twin.
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className={cn("border-[var(--border)]", className)}>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Activity className="w-4 h-4 text-blue-400" />
            Patient Digital Twin — {patientName}
            <Badge variant="secondary" className="text-[10px]">
              {visits.length} visits · {rxCount} Rx · {docCount} docs
            </Badge>
          </CardTitle>

          <div className="flex items-center gap-1.5">
            {(["timeline", "vitals", "family"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={cn(
                  "px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors border",
                  activeTab === tab
                    ? "bg-blue-500/15 border-blue-500/40 text-blue-300"
                    : "bg-[var(--surface)] border-[var(--border)] text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
                )}
              >
                {tab === "timeline" ? "Timeline" : tab === "vitals" ? "Vitals & Labs" : "Hereditary Tree"}
              </button>
            ))}
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              onClick={() => void loadTwin()}
              title="Refresh Digital Twin"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {error && (
          <div className="p-2.5 rounded-lg border border-red-500/30 bg-red-500/10 text-xs text-red-300">
            {error}
          </div>
        )}

        {activeTab !== "family" && (
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] uppercase tracking-wider text-[var(--foreground-subtle)] mr-1">
              Range:
            </span>
            {(["3M", "6M", "1Y", "All"] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={cn(
                  "px-2 py-0.5 rounded text-[10px] font-medium border transition-colors",
                  range === r
                    ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                    : "border-[var(--border)] text-[var(--foreground-muted)]"
                )}
              >
                {r}
              </button>
            ))}
          </div>
        )}

        {isLoading ? (
          <div className="py-10 flex items-center justify-center text-xs text-[var(--foreground-subtle)] gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading longitudinal history...
          </div>
        ) : activeTab === "timeline" ? (
          filteredVisits.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--foreground-subtle)]">
              No visits recorded in the selected {range} window.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {filteredVisits.map((v) => (
                  <div
                    key={v.consultationId}
                    onClick={() => setSelectedVisitId(v.consultationId)}
                    className={cn(
                      "p-3 rounded-lg border cursor-pointer transition-colors space-y-1",
                      selectedVisit?.consultationId === v.consultationId
                        ? "border-blue-500/50 bg-blue-500/10"
                        : "border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-elevated)]"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--foreground)] flex items-center gap-1.5">
                        <Calendar className="w-3 h-3 text-blue-400" />
                        {v.dateLabel}
                      </span>
                      {v.versionId && (
                        <a
                          href={`/api/clinical/approved/${encodeURIComponent(v.versionId)}?format=html`}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 text-[10px] text-blue-400 hover:underline"
                        >
                          <FileText className="w-2.5 h-2.5" /> Print Rx <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      )}
                    </div>
                    <p className="text-xs text-[var(--foreground-muted)] truncate">{v.chiefComplaint}</p>
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {v.diagnoses.slice(0, 2).map((d, i) => (
                        <Badge key={i} variant="secondary" className="text-[9px]">
                          {d}
                        </Badge>
                      ))}
                      {v.medications.length > 0 && (
                        <Badge variant="outline" className="text-[9px] gap-1">
                          <Pill className="w-2.5 h-2.5 text-emerald-400" />
                          {v.medications.length} med(s)
                        </Badge>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div>
                <FlashbackCard patientName={patientName} visitData={flashbackData} />
              </div>
            </div>
          )
        ) : activeTab === "vitals" ? (
          chartData.length === 0 ? (
            <div className="py-10 text-center space-y-1">
              <HeartPulse className="w-6 h-6 text-[var(--foreground-subtle)] mx-auto opacity-50" />
              <p className="text-xs text-[var(--foreground-subtle)]">
                No longitudinal vital measurements recorded in this range.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {chartData.length === 1 && (
                <p className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded px-2.5 py-1">
                  Single measurement point recorded — trend lines will connect as additional visits are sealed.
                </p>
              )}
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} stroke="#94a3b8" />
                    <YAxis tick={{ fontSize: 10 }} stroke="#94a3b8" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "var(--card)",
                        borderColor: "var(--border)",
                        fontSize: "11px",
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: "11px" }} />
                    <Line type="monotone" dataKey="bp_systolic" name="BP Systolic (mmHg)" stroke="#ef4444" strokeWidth={2} connectNulls dot={{ r: 3 }} />
                    <Line type="monotone" dataKey="bp_diastolic" name="BP Diastolic (mmHg)" stroke="#f97316" strokeWidth={2} connectNulls dot={{ r: 3 }} />
                    <Line type="monotone" dataKey="glucose" name="Glucose (mg/dL)" stroke="#3b82f6" strokeWidth={2} connectNulls dot={{ r: 3 }} />
                    <Line type="monotone" dataKey="spo2" name="SpO₂ (%)" stroke="#10b981" strokeWidth={2} connectNulls dot={{ r: 3 }} />
                    <Line type="monotone" dataKey="hba1c" name="HbA1c (%)" stroke="#a855f7" strokeWidth={2} connectNulls dot={{ r: 3 }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          )
        ) : (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs text-[var(--foreground-muted)]">
              <GitBranch className="w-3.5 h-3.5 text-purple-400" />
              <span>Hereditary Risk &amp; Family Lineage</span>
            </div>
            <FamilyHealthGraph patientId={patientId} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
