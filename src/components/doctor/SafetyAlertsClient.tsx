"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Shield, ShieldAlert, AlertTriangle, CheckCircle2, X, ChevronRight,
  Search, User, XCircle, Eye, Bell, BellOff, Loader2, RefreshCw
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn, formatDate } from "@/lib/utils";
import type { SafetyAlert, AlertSeverity, AlertType } from "@/lib/types";

type AlertWithPatient = SafetyAlert & { patient_name: string; patient_id: string };

const SEVERITY_CONFIG: Record<AlertSeverity, {
  label: string;
  variant: "critical" | "destructive" | "warning" | "default";
  color: string;
  bg: string;
  borderColor: string;
  icon: typeof ShieldAlert;
}> = {
  critical: { label: "CRITICAL", variant: "critical", color: "text-red-400", bg: "bg-red-500/10", borderColor: "border-red-500/30", icon: ShieldAlert },
  high: { label: "HIGH", variant: "destructive", color: "text-orange-400", bg: "bg-orange-500/10", borderColor: "border-orange-500/30", icon: AlertTriangle },
  medium: { label: "MEDIUM", variant: "warning", color: "text-amber-400", bg: "bg-amber-500/10", borderColor: "border-amber-500/30", icon: AlertTriangle },
  low: { label: "LOW", variant: "default", color: "text-blue-400", bg: "bg-blue-500/10", borderColor: "border-blue-500/30", icon: Bell },
};

const TYPE_LABELS: Record<AlertType, string> = {
  drug_interaction: "Drug Interaction",
  allergy: "Allergy Alert",
  contraindication: "Contraindication",
  dosage: "Dosage Warning",
};

function getStats(alerts: AlertWithPatient[]) {
  const active = alerts.filter((a) => !a.acknowledged);
  return [
    { label: "Active Alerts", value: active.length.toString(), icon: ShieldAlert, color: "text-red-400", bg: "bg-red-500/10" },
    { label: "Critical", value: active.filter((a) => a.severity === "critical").length.toString(), icon: XCircle, color: "text-red-400", bg: "bg-red-500/10" },
    { label: "Acknowledged", value: alerts.filter((a) => a.acknowledged).length.toString(), icon: CheckCircle2, color: "text-green-400", bg: "bg-green-500/10" },
    { label: "Patients Affected", value: new Set(alerts.map((a) => a.patient_id).filter(Boolean)).size.toString(), icon: User, color: "text-blue-400", bg: "bg-blue-500/10" },
  ];
}

function AlertDetailModal({
  alert,
  onClose,
  onAcknowledge,
  isSaving,
}: {
  alert: AlertWithPatient;
  onClose: () => void;
  onAcknowledge: (id: string, reason: string) => void;
  isSaving: boolean;
}) {
  const [overrideReason, setOverrideReason] = useState("");
  const cfg = SEVERITY_CONFIG[alert.severity] ?? SEVERITY_CONFIG.medium;
  const isCriticalOrHigh = alert.severity === "critical" || alert.severity === "high";

  const handleAck = () => {
    if (isCriticalOrHigh && overrideReason.trim().length < 3) return;
    onAcknowledge(alert.id, overrideReason.trim() || "Acknowledged by physician");
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm"
      onClick={(e) => { if (e.target === e.currentTarget && !isCriticalOrHigh) onClose(); }}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.92, y: 16 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.92, y: 16 }}
        transition={{ type: "spring", stiffness: 400, damping: 30 }}
        className={cn(
          "relative w-full max-w-lg mx-4 rounded-2xl border overflow-hidden bg-[var(--card)]",
          cfg.borderColor,
          alert.severity === "critical" && "shadow-[0_0_40px_rgba(239,68,68,0.3)]"
        )}
      >
        <div
          className={cn(
            "px-5 py-4",
            alert.severity === "critical"
              ? "bg-red-600"
              : alert.severity === "high"
              ? "bg-orange-600"
              : alert.severity === "medium"
              ? "bg-amber-600"
              : "bg-blue-600"
          )}
        >
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-full bg-white/15 shrink-0">
              <ShieldAlert className="w-5 h-5 text-white" />
            </div>
            <div className="flex-1">
              <p className="text-[10px] font-bold uppercase tracking-widest text-white/70">
                {cfg.label} · {TYPE_LABELS[alert.alert_type] ?? alert.alert_type}
              </p>
              <h2 className="text-sm font-bold text-white leading-tight mt-0.5">{alert.title}</h2>
              <p className="text-[10px] text-white/70 mt-0.5">
                {alert.patient_name} · {formatDate(alert.created_at)}
              </p>
            </div>
            <button onClick={onClose} className="text-white/70 hover:text-white transition-colors">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="px-5 py-4 space-y-4">
          {alert.drug_a && alert.drug_b && (
            <div className="flex items-center gap-2 p-3 rounded-xl bg-[var(--background)] border border-[var(--border)]">
              <span className="px-2.5 py-1 rounded-lg bg-red-500/20 text-red-300 text-xs font-bold border border-red-500/30">
                {alert.drug_a}
              </span>
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
              <span className="px-2.5 py-1 rounded-lg bg-red-500/20 text-red-300 text-xs font-bold border border-red-500/30">
                {alert.drug_b}
              </span>
            </div>
          )}

          <div>
            <p className="text-[10px] uppercase tracking-wider text-[var(--foreground-subtle)] font-semibold mb-1">
              Description
            </p>
            <p className="text-sm text-[var(--foreground)] leading-relaxed">{alert.description}</p>
          </div>

          {alert.mechanism && (
            <div>
              <p className="text-[10px] uppercase tracking-wider text-[var(--foreground-subtle)] font-semibold mb-1">
                Mechanism
              </p>
              <p className="text-sm text-[var(--foreground)] leading-relaxed">{alert.mechanism}</p>
            </div>
          )}

          {alert.alternatives && alert.alternatives.length > 0 && (
            <div className="p-3 rounded-xl bg-green-500/8 border border-green-500/20">
              <p className="text-[10px] uppercase tracking-wider text-green-400 font-semibold mb-2 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> Recommended Actions / Alternatives
              </p>
              <ul className="space-y-1.5">
                {alert.alternatives.map((alt, i) => (
                  <li key={i} className="flex items-start gap-1.5 text-xs text-green-300">
                    <ChevronRight className="w-3 h-3 shrink-0 mt-0.5" />
                    <span>{alt}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {alert.acknowledged ? (
            <div className="p-3 rounded-xl bg-green-500/10 border border-green-500/25">
              <p className="text-xs text-green-400 font-medium flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Acknowledged {alert.acknowledged_by ? `by ${alert.acknowledged_by}` : ""}
              </p>
              {alert.override_reason && (
                <p className="text-xs text-green-300/70 mt-1.5 pl-5">{alert.override_reason}</p>
              )}
            </div>
          ) : (
            <>
              <div>
                <label className="text-[10px] uppercase tracking-wider text-[var(--foreground-subtle)] font-semibold block mb-1.5">
                  {isCriticalOrHigh ? "Override Reason (required, min 3 chars)" : "Acknowledgement Note (optional)"}
                </label>
                <textarea
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder={
                    isCriticalOrHigh
                      ? "Risk-benefit discussed with patient; alternative not suitable because..."
                      : "Optional note..."
                  }
                  rows={2}
                  className="w-full px-3 py-2 text-xs bg-[var(--background)] border border-[var(--border)] rounded-lg text-[var(--foreground)] placeholder-[var(--foreground-subtle)] focus:outline-none focus:border-amber-500/50 resize-none"
                />
              </div>

              <div className="flex gap-2">
                {!isCriticalOrHigh && (
                  <button
                    onClick={onClose}
                    className="flex-1 py-2 rounded-xl text-xs font-medium text-[var(--foreground-muted)] bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--foreground-subtle)] transition-colors"
                  >
                    Dismiss
                  </button>
                )}
                <button
                  onClick={handleAck}
                  disabled={isSaving || (isCriticalOrHigh && overrideReason.trim().length < 3)}
                  className={cn(
                    "flex-1 py-2 rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-1.5",
                    isCriticalOrHigh
                      ? "bg-red-600 hover:bg-red-700 text-white disabled:opacity-40 disabled:cursor-not-allowed"
                      : "bg-amber-600 hover:bg-amber-700 text-white"
                  )}
                >
                  {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {isCriticalOrHigh ? "Override & Document" : "Acknowledge"}
                </button>
              </div>
            </>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}

function AlertRow({
  alert,
  index,
  onClick,
}: {
  alert: AlertWithPatient;
  index: number;
  onClick: () => void;
}) {
  const cfg = SEVERITY_CONFIG[alert.severity] ?? SEVERITY_CONFIG.medium;
  const SeverityIcon = cfg.icon;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.03 }}
      onClick={onClick}
      className={cn(
        "flex items-center gap-4 p-4 rounded-xl border transition-all cursor-pointer group",
        alert.acknowledged
          ? "border-[var(--border-subtle)] opacity-60 hover:opacity-80"
          : cn(cfg.borderColor, cfg.bg, "hover:brightness-110")
      )}
    >
      <div
        className={cn(
          "flex items-center justify-center w-10 h-10 rounded-full shrink-0",
          alert.severity === "critical"
            ? "bg-red-500/20"
            : alert.severity === "high"
            ? "bg-orange-500/20"
            : alert.severity === "medium"
            ? "bg-amber-500/20"
            : "bg-blue-500/20"
        )}
      >
        <SeverityIcon className={cn("w-5 h-5", cfg.color)} />
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <Badge variant={cfg.variant} className="text-[9px] py-0 px-1.5 h-3.5 uppercase tracking-wider">
            {cfg.label}
          </Badge>
          <span className="text-[10px] text-[var(--foreground-subtle)]">
            {TYPE_LABELS[alert.alert_type] ?? alert.alert_type}
          </span>
          {alert.acknowledged && (
            <Badge variant="success" className="text-[9px] py-0 px-1.5 h-3.5 gap-0.5">
              <CheckCircle2 className="w-2.5 h-2.5" /> Resolved
            </Badge>
          )}
        </div>
        <p className="text-sm font-medium text-[var(--foreground)] mt-1 truncate">{alert.title}</p>
        <div className="flex items-center gap-3 mt-1">
          <span className="text-xs text-[var(--foreground-muted)] flex items-center gap-1">
            <User className="w-3 h-3" /> {alert.patient_name}
          </span>
          {alert.drug_a && alert.drug_b && (
            <span className="text-xs text-[var(--foreground-subtle)]">
              {alert.drug_a} ✕ {alert.drug_b}
            </span>
          )}
        </div>
      </div>

      <div className="text-right shrink-0">
        <p className="text-[10px] text-[var(--foreground-subtle)]">{formatDate(alert.created_at)}</p>
        <p className="text-[10px] text-[var(--foreground-subtle)] mt-0.5">
          {new Date(alert.created_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
        </p>
      </div>

      <ChevronRight className="w-4 h-4 text-[var(--foreground-subtle)] opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
    </motion.div>
  );
}

interface SafetyAlertsClientProps {
  user?: { id: string; name: string; email: string; role: string };
  initialId?: string | null;
  initialVersion?: string | null;
}

export function SafetyAlertsClient({ user, initialId }: SafetyAlertsClientProps) {
  const [alerts, setAlerts] = useState<AlertWithPatient[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [severityFilter, setSeverityFilter] = useState<"all" | AlertSeverity>("all");
  const [showAcknowledged, setShowAcknowledged] = useState(true);
  const [selectedAlert, setSelectedAlert] = useState<AlertWithPatient | null>(null);

  const loadAlerts = useCallback(async () => {
    setError(null);
    try {
      const url = initialId
        ? `/api/safety?consultationId=${encodeURIComponent(initialId)}`
        : "/api/safety";
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error(`Failed to fetch safety alerts (HTTP ${res.status})`);
      const json = (await res.json()) as {
        alerts?: Array<
          SafetyAlert & {
            consultations?: { patient_id?: string; patients?: { name?: string } | null } | null;
          }
        >;
      };
      const normalized: AlertWithPatient[] = (json.alerts ?? []).map((a) => ({
        ...a,
        patient_name: a.consultations?.patients?.name || "Patient",
        patient_id: a.consultations?.patient_id || a.consultation_id || "",
      }));
      setAlerts(normalized);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load safety alerts.");
    } finally {
      setIsLoading(false);
    }
  }, [initialId]);

  useEffect(() => {
    void loadAlerts();
  }, [loadAlerts]);

  const handleAcknowledge = async (id: string, reason: string) => {
    setIsSaving(true);
    try {
      const res = await fetch("/api/safety", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, acknowledged: true, override_reason: reason }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setAlerts((prev) =>
        prev.map((a) =>
          a.id === id
            ? {
                ...a,
                acknowledged: true,
                acknowledged_by: user ? `Dr. ${user.name}` : "Clinician",
                override_reason: reason,
              }
            : a
        )
      );
      setSelectedAlert(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to acknowledge alert.");
    } finally {
      setIsSaving(false);
    }
  };

  const filteredAlerts = useMemo(() => {
    return alerts
      .filter((a) => {
        if (!showAcknowledged && a.acknowledged) return false;
        if (severityFilter !== "all" && a.severity !== severityFilter) return false;
        const q = searchQuery.toLowerCase();
        return (
          a.title.toLowerCase().includes(q) ||
          a.patient_name.toLowerCase().includes(q) ||
          a.description.toLowerCase().includes(q) ||
          (a.drug_a?.toLowerCase().includes(q) ?? false) ||
          (a.drug_b?.toLowerCase().includes(q) ?? false)
        );
      })
      .sort((a, b) => {
        if (a.acknowledged !== b.acknowledged) return a.acknowledged ? 1 : -1;
        const order: Record<AlertSeverity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
        return (order[a.severity] ?? 3) - (order[b.severity] ?? 3);
      });
  }, [alerts, searchQuery, severityFilter, showAcknowledged]);

  const stats = getStats(alerts);

  return (
    <div className="p-6 space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[var(--foreground)] flex items-center gap-2">
            <Shield className="w-5 h-5 text-red-400" />
            Safety Alerts
          </h1>
          <p className="text-sm text-[var(--foreground-muted)] mt-0.5">
            Drug interactions, allergies &amp; contraindication monitoring
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5 text-xs"
            onClick={() => setShowAcknowledged(!showAcknowledged)}
          >
            {showAcknowledged ? <BellOff className="w-3.5 h-3.5" /> : <Bell className="w-3.5 h-3.5" />}
            {showAcknowledged ? "Hide Resolved" : "Show Resolved"}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5 text-xs"
            onClick={() => void loadAlerts()}
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-500/30 bg-red-500/10 flex items-center justify-between text-xs text-red-300">
          <span>{error}</span>
          <Button size="sm" variant="outline" onClick={() => void loadAlerts()}>
            Retry
          </Button>
        </div>
      )}

      {alerts.some((a) => a.severity === "critical" && !a.acknowledged) && (
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex flex-wrap items-center gap-3 p-4 rounded-xl border-2 border-red-500/50 bg-red-500/10 shadow-[0_0_30px_rgba(239,68,68,0.15)]"
        >
          <div className="w-10 h-10 rounded-full bg-red-500/20 flex items-center justify-center animate-pulse">
            <ShieldAlert className="w-5 h-5 text-red-400" />
          </div>
          <div className="flex-1">
            <p className="text-xs font-bold text-red-400 uppercase tracking-wider">
              Critical Alerts Require Immediate Attention
            </p>
            <p className="text-sm text-red-300 mt-0.5">
              {alerts.filter((a) => a.severity === "critical" && !a.acknowledged).length} critical alert(s)
              must be reviewed and documented before proceeding
            </p>
          </div>
          <Button
            size="sm"
            className="bg-red-600 hover:bg-red-700 text-white gap-1.5"
            onClick={() => {
              const firstCritical = alerts.find((a) => a.severity === "critical" && !a.acknowledged);
              if (firstCritical) setSelectedAlert(firstCritical);
            }}
          >
            <Eye className="w-3.5 h-3.5" />
            Review Now
          </Button>
        </motion.div>
      )}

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

      <div className="flex items-center gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--foreground-subtle)]" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by alert, patient, or drug name..."
            className="w-full pl-9 pr-4 py-2 text-sm bg-[var(--surface)] border border-[var(--border)] rounded-xl text-[var(--foreground)] placeholder-[var(--foreground-subtle)] focus:outline-none focus:border-blue-500/50 transition-colors"
          />
        </div>
        <div className="flex items-center gap-1.5">
          {(["all", "critical", "high", "medium", "low"] as const).map((sev) => {
            const sevCfg = sev !== "all" ? SEVERITY_CONFIG[sev] : null;
            return (
              <button
                key={sev}
                onClick={() => setSeverityFilter(sev)}
                className={cn(
                  "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors border",
                  severityFilter === sev
                    ? sev === "all"
                      ? "bg-blue-500/15 border-blue-500/30 text-blue-400"
                      : cn(sevCfg!.bg, sevCfg!.borderColor, sevCfg!.color)
                    : "bg-[var(--surface)] border-[var(--border)] text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
                )}
              >
                {sev === "all" ? "All" : sevCfg!.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2">
        {isLoading ? (
          <div className="flex items-center justify-center py-16 text-xs text-[var(--foreground-subtle)] gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading safety alerts...
          </div>
        ) : filteredAlerts.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-[var(--foreground-subtle)]">
            <Shield className="w-10 h-10 mb-3 opacity-30" />
            <p className="text-sm">No alerts match your criteria</p>
            <p className="text-xs mt-1">All clear — no active safety concerns</p>
          </div>
        ) : (
          filteredAlerts.map((alert, i) => (
            <AlertRow
              key={alert.id}
              alert={alert}
              index={i}
              onClick={() => setSelectedAlert(alert)}
            />
          ))
        )}
      </div>

      <AnimatePresence>
        {selectedAlert && (
          <AlertDetailModal
            alert={selectedAlert}
            onClose={() => setSelectedAlert(null)}
            onAcknowledge={handleAcknowledge}
            isSaving={isSaving}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
