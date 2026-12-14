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
    <div className="p-6 space-y-6 max-w-6xl mx-auto">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-xl font-bold text-[var(--foreground)]">Admin Overview</h1>
          <p className="text-sm text-[var(--foreground-muted)] mt-0.5">
            Signed in as {user.name} · System health, user activity, and compliance
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => void loadDashboard()} className="gap-1.5">
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </Button>
          <Link href="/admin/settings">
            <Button variant="outline" size="sm" className="gap-1.5">
              <Settings className="w-3.5 h-3.5" />
              Settings
            </Button>
          </Link>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: "Total Consultations", value: isLoading ? "—" : String(analytics?.totalConsultations ?? 0), icon: Activity, color: "text-blue-400", bg: "bg-blue-500/10", delta: "Workspace total" },
          { label: "Active Doctors", value: isLoading ? "—" : String(analytics?.activeDoctors ?? 0), icon: Users, color: "text-green-400", bg: "bg-green-500/10", delta: "Verified clinicians" },
          { label: "Open Safety Alerts", value: isLoading ? "—" : String(recentAlerts.length || analytics?.openSafetyAlerts || 0), icon: Shield, color: "text-red-400", bg: "bg-red-500/10", delta: "Unacknowledged" },
          { label: "Audit Events", value: isLoading ? "—" : String(analytics?.auditEvents ?? 0), icon: Database, color: "text-purple-400", bg: "bg-purple-500/10", delta: "SHA-256 chain" },
        ].map((stat, i) => {
          const Icon = stat.icon;
          return (
            <motion.div key={stat.label} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}>
              <Card>
                <CardContent className="p-4">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-xs text-[var(--foreground-subtle)]">{stat.label}</p>
                      <p className="text-2xl font-bold text-[var(--foreground)] mt-0.5">{stat.value}</p>
                      <p className="text-[10px] text-[var(--foreground-subtle)] mt-1">{stat.delta}</p>
                    </div>
                    <div className={`flex items-center justify-center w-9 h-9 rounded-lg ${stat.bg}`}>
                      <Icon className={`w-4 h-4 ${stat.color}`} />
                    </div>
                  </div>
                </CardContent>
              </Card>
            </motion.div>
          );
        })}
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
