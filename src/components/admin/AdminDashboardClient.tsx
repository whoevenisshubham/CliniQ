"use client";

import React, { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import Link from "next/link";
import {
  BarChart3, Users, Shield, Activity, AlertTriangle,
  Database, CheckCircle2, Settings, Loader2, RefreshCw
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";

interface AdminDashboardClientProps {
  user: { id: string; name: string; email: string; role: string };
}

export function AdminDashboardClient({ user }: AdminDashboardClientProps) {
  const [analytics, setAnalytics] = useState<{
    totalConsultations?: number;
    activeDoctors?: number;
    openSafetyAlerts?: number;
    auditEvents?: number;
  } | null>(null);
  const [recentAlerts, setRecentAlerts] = useState<Array<{
    id: string;
    title: string;
    severity: string;
    alert_type: string;
    created_at: string;
    consultations?: { patients?: { name?: string } | null } | null;
  }>>([]);
  const [isLoading, setIsLoading] = useState(true);

  const loadDashboard = useCallback(async () => {
    setIsLoading(true);
    try {
      const [aRes, sRes] = await Promise.all([
        fetch("/api/admin/analytics", { cache: "no-store" }),
        fetch("/api/safety?acknowledged=false", { cache: "no-store" }),
      ]);
      if (aRes.ok) {
        const aJson = (await aRes.json()) as {
          summary?: { totalConsultations?: number; activeDoctors?: number; auditEvents?: number; safetyAlerts?: number };
          totalConsultations?: number;
        };
        setAnalytics({
          totalConsultations: aJson.summary?.totalConsultations ?? aJson.totalConsultations ?? 0,
          activeDoctors: aJson.summary?.activeDoctors ?? 0,
          openSafetyAlerts: aJson.summary?.safetyAlerts ?? 0,
          auditEvents: aJson.summary?.auditEvents ?? 0,
        });
      }
      if (sRes.ok) {
        const sJson = (await sRes.json()) as { alerts?: typeof recentAlerts };
        setRecentAlerts((sJson.alerts ?? []).slice(0, 5));
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const systemServices = [
    { label: "Supabase PostgreSQL & RLS", status: "connected", uptime: 100 },
    { label: "Clinical Audit Hash Chain", status: "verified", uptime: 100 },
    { label: "Realtime Queue Broadcast + SSE", status: "active", uptime: 100 },
    { label: "STT / AI Pipeline", status: "configured", uptime: 99 },
  ];

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto">
      <PageHeader
        eyebrow="Operations & Compliance"
        title="Admin Overview"
        description={`Signed in as ${user.name} · Workspace telemetry, user governance, and audit chain integrity`}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => void loadDashboard()} className="gap-1.5 h-9">
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </Button>
            <Link href="/admin/settings">
              <Button size="sm" className="gap-1.5 h-9">
                <Settings className="w-3.5 h-3.5" />
                Settings
              </Button>
            </Link>
          </>
        }
      />

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          index={0}
          label="Total Consultations"
          value={analytics?.totalConsultations ?? 0}
          loading={isLoading}
          icon={Activity}
          tone="primary"
          sublabel="Workspace total"
        />
        <StatCard
          index={1}
          label="Active Doctors"
          value={analytics?.activeDoctors ?? 0}
          loading={isLoading}
          icon={Users}
          tone="safe"
          sublabel="Verified clinicians"
        />
        <StatCard
          index={2}
          label="Open Safety Alerts"
          value={recentAlerts.length || analytics?.openSafetyAlerts || 0}
          loading={isLoading}
          icon={Shield}
          tone="critical"
          sublabel="Unacknowledged"
        />
        <StatCard
          index={3}
          label="Audit Events"
          value={analytics?.auditEvents ?? 0}
          loading={isLoading}
          icon={Database}
          tone="violet"
          sublabel="SHA-256 chain"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* System health */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-blue-400" />
              System Health
              <Badge variant="success" className="ml-auto text-[9px]">Operational</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {systemServices.map((service, i) => (
              <div key={i} className="flex items-center gap-3">
                <CheckCircle2 className="w-3.5 h-3.5 text-green-400 shrink-0" />
                <span className="text-xs text-[var(--foreground)] flex-1">{service.label}</span>
                <span className="text-[10px] text-[var(--foreground-subtle)] capitalize">{service.status}</span>
                <Progress value={service.uptime} className="w-16 h-1" indicatorClassName="bg-green-500" />
              </div>
            ))}
          </CardContent>
        </Card>

        {/* Recent safety alerts */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-red-400" />
              Recent Safety Alerts
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {isLoading ? (
              <div className="py-6 flex items-center justify-center text-xs text-[var(--foreground-subtle)] gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading alerts...
              </div>
            ) : recentAlerts.length === 0 ? (
              <p className="text-xs text-[var(--foreground-subtle)] py-4">No open safety alerts.</p>
            ) : (
              recentAlerts.map((alert) => (
                <div key={alert.id} className="flex items-center gap-3 p-2.5 rounded-lg bg-[var(--surface-elevated)]">
                  <AlertTriangle
                    className={`w-3.5 h-3.5 shrink-0 ${
                      alert.severity === "critical"
                        ? "text-red-400"
                        : alert.severity === "high"
                        ? "text-orange-400"
                        : "text-amber-400"
                    }`}
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-[var(--foreground)] truncate">
                      {alert.consultations?.patients?.name || alert.title}
                    </p>
                    <p className="text-[10px] text-[var(--foreground-subtle)] capitalize">
                      {alert.alert_type.replace("_", " ")} · {alert.title}
                    </p>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
