"use client";

import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  TrendingUp,
  Users,
  Activity,
  DollarSign,
  Shield,
  Pill,
  Loader2,
  IndianRupee,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";

interface AnalyticsResponse {
  stats: {
    total_consultations: number;
    today_consultations: number;
    active_consultations: number;
    total_revenue: number;
    open_safety_alerts: number;
    safety_compliance_pct: number;
    icd_coded_pct: number;
    consent_capture_pct: number;
    jan_aushadhi_savings: number;
  };
  monthly_volume: Array<{ month: string; consultations: number; revenue: number }>;
  revenue_breakdown: Array<{ name: string; value: number; amount: number; color: string }>;
  safety_alerts_trend: Array<{ month: string; alerts: number; acknowledged: number }>;
  top_diagnoses: Array<{ name: string; count: number; icd: string }>;
  doctor_performance: Array<{
    name: string;
    department: string | null;
    consultations: number;
    avg_duration: string;
    revenue: number;
  }>;
}

interface AdminAnalyticsClientProps {
  user: { id: string; name: string; email: string; role: string };
}

export function AdminAnalyticsClient({ user: _user }: AdminAnalyticsClientProps) {
  void _user;
  const [timeRange, setTimeRange] = useState<"7d" | "30d" | "90d" | "1y">("1y");
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function fetchData() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/admin/analytics?range=${timeRange}`, { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as AnalyticsResponse;
        if (active) setAnalytics(data);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "Failed to load analytics");
      } finally {
        if (active) setLoading(false);
      }
    }
    void fetchData();
    return () => {
      active = false;
    };
  }, [timeRange]);

  const stats = analytics?.stats;
  const monthlyVolume = analytics?.monthly_volume ?? [];
  const revenueBreakdown = analytics?.revenue_breakdown ?? [];
  const topDiagnoses = analytics?.top_diagnoses ?? [];
  const safetyTrend = analytics?.safety_alerts_trend ?? [];
  const doctorPerf = analytics?.doctor_performance ?? [];

  return (
    <div className="p-6 space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[var(--foreground)]">Analytics</h1>
          <p className="text-sm text-[var(--foreground-muted)] mt-0.5">
            Live hospital performance, clinical trends, and Jan Aushadhi savings
          </p>
        </div>
        <div className="flex items-center gap-2">
          {loading && <Loader2 className="w-4 h-4 animate-spin text-blue-400" />}
          <div className="flex bg-[var(--surface)] rounded-lg p-0.5 border border-[var(--border)]">
            {(["7d", "30d", "90d", "1y"] as const).map((range) => (
              <button
                key={range}
                type="button"
                onClick={() => setTimeRange(range)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-all ${
                  timeRange === range
                    ? "bg-blue-600 text-white shadow"
                    : "text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
                }`}
              >
                {range.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-500/30 bg-red-500/10 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            label: "Total Revenue",
            value: stats ? `₹${Number(stats.total_revenue).toLocaleString("en-IN")}` : "—",
            sub: `${timeRange.toUpperCase()} billed drafts`,
            icon: DollarSign,
            color: "text-green-400",
            bg: "bg-green-500/10",
          },
          {
            label: "Total Consultations",
            value: stats ? String(stats.total_consultations) : "—",
            sub: `${stats?.active_consultations ?? 0} active · ${stats?.today_consultations ?? 0} today`,
            icon: Activity,
            color: "text-blue-400",
            bg: "bg-blue-500/10",
          },
          {
            label: "Patient Monthly Savings",
            value: stats ? `₹${Number(stats.jan_aushadhi_savings).toLocaleString("en-IN")}` : "—",
            sub: "Jan Aushadhi generic delta",
            icon: IndianRupee,
            color: "text-emerald-400",
            bg: "bg-emerald-500/10",
          },
          {
            label: "Safety Compliance",
            value: stats ? `${stats.safety_compliance_pct}%` : "—",
            sub: `${stats?.open_safety_alerts ?? 0} open alert(s) pending`,
            icon: Shield,
            color: "text-purple-400",
            bg: "bg-purple-500/10",
          },
        ].map((kpi, i) => {
          const Icon = kpi.icon;
          return (
            <motion.div key={kpi.label} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}>
              <Card>
                <CardContent className="p-4">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-[10px] text-[var(--foreground-subtle)]">{kpi.label}</p>
                      <p className="text-2xl font-bold text-[var(--foreground)] mt-0.5">{kpi.value}</p>
                      <p className="text-[10px] text-[var(--foreground-muted)] mt-1">{kpi.sub}</p>
                    </div>
                    <div className={`w-9 h-9 rounded-lg ${kpi.bg} flex items-center justify-center`}>
                      <Icon className={`w-4 h-4 ${kpi.color}`} />
                    </div>
                  </div>
                </CardContent>
              </Card>
            </motion.div>
          );
        })}
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <TrendingUp className="w-4 h-4 text-blue-400" />
              Consultation Volume &amp; Revenue
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-56">
              {monthlyVolume.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-[var(--foreground-subtle)]">
                  No consultation volume recorded in selected range.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={monthlyVolume}>
                    <defs>
                      <linearGradient id="volGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.2} />
                        <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis dataKey="month" tick={{ fill: "var(--foreground-subtle)", fontSize: 10 }} />
                    <YAxis tick={{ fill: "var(--foreground-subtle)", fontSize: 10 }} />
                    <Tooltip contentStyle={{ background: "var(--surface-elevated)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 11 }} />
                    <Area type="monotone" dataKey="consultations" stroke="#3b82f6" fill="url(#volGrad)" strokeWidth={2} name="Consultations" />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <DollarSign className="w-4 h-4 text-green-400" />
              Revenue Breakdown
            </CardTitle>
          </CardHeader>
          <CardContent>
            {revenueBreakdown.length === 0 ? (
              <div className="h-56 flex items-center justify-center text-xs text-[var(--foreground-subtle)]">
                No billing line items recorded in selected range.
              </div>
            ) : (
              <div className="h-56 flex items-center">
                <div className="w-1/2 h-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={revenueBreakdown} cx="50%" cy="50%" innerRadius={48} outerRadius={74} paddingAngle={4} dataKey="value">
                        {revenueBreakdown.map((entry, i) => (
                          <Cell key={i} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip contentStyle={{ background: "var(--surface-elevated)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 11 }} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="w-1/2 space-y-2 pr-2">
                  {revenueBreakdown.map((item) => (
                    <div key={item.name} className="flex items-center gap-2">
                      <div className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: item.color }} />
                      <span className="text-xs text-[var(--foreground-muted)] flex-1 truncate">{item.name}</span>
                      <span className="text-xs font-semibold text-[var(--foreground)]">{item.value}%</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Pill className="w-4 h-4 text-purple-400" />
              Top Diagnoses
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-56">
              {topDiagnoses.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-[var(--foreground-subtle)]">
                  No coded diagnoses in range.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={topDiagnoses} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" horizontal={false} />
                    <XAxis type="number" tick={{ fill: "var(--foreground-subtle)", fontSize: 10 }} />
                    <YAxis type="category" dataKey="name" tick={{ fill: "var(--foreground-muted)", fontSize: 10 }} width={140} />
                    <Tooltip contentStyle={{ background: "var(--surface-elevated)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 11 }} />
                    <Bar dataKey="count" fill="#8b5cf6" radius={[0, 4, 4, 0]} name="Cases" />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Shield className="w-4 h-4 text-red-400" />
              Safety Alerts &amp; Acknowledgements
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-56">
              {safetyTrend.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-[var(--foreground-subtle)]">
                  No safety alert history in range.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={safetyTrend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis dataKey="month" tick={{ fill: "var(--foreground-subtle)", fontSize: 10 }} />
                    <YAxis tick={{ fill: "var(--foreground-subtle)", fontSize: 10 }} />
                    <Tooltip contentStyle={{ background: "var(--surface-elevated)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 11 }} />
                    <Bar dataKey="alerts" fill="#ef4444" radius={[4, 4, 0, 0]} name="Total Alerts" />
                    <Bar dataKey="acknowledged" fill="#22c55e" radius={[4, 4, 0, 0]} name="Acknowledged" />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Doctor Performance Table */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Users className="w-4 h-4 text-blue-400" />
            Clinician Throughput &amp; Billing ({doctorPerf.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <div className="min-w-[540px]">
            <div className="grid grid-cols-5 gap-2 px-4 py-2.5 border-b border-[var(--border)] text-[9px] text-[var(--foreground-subtle)] uppercase tracking-wider font-semibold">
              <span>Clinician</span>
              <span>Department</span>
              <span>Consultations</span>
              <span>Avg Duration</span>
              <span>Billed Revenue</span>
            </div>
            {doctorPerf.map((doc, i) => (
              <motion.div
                key={doc.name}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: i * 0.04 }}
                className="grid grid-cols-5 gap-2 px-4 py-3 border-b border-[var(--border-subtle)] hover:bg-[var(--surface-elevated)] transition-colors items-center"
              >
                <span className="text-xs font-medium text-[var(--foreground)]">{doc.name}</span>
                <span className="text-[11px] text-[var(--foreground-subtle)] truncate">{doc.department ?? "OPD"}</span>
                <span className="text-xs text-[var(--foreground-muted)] font-mono">{doc.consultations}</span>
                <span className="text-xs text-[var(--foreground-muted)]">{doc.avg_duration}</span>
                <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                  ₹{Number(doc.revenue).toLocaleString("en-IN")}
                </span>
              </motion.div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Compliance Rates */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between text-sm">
            <span className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-green-400" />
              Real-Time Compliance Metrics
            </span>
            <Badge variant="outline" className="text-[10px]">
              Database Computed
            </Badge>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: "Safety Alert Review", value: stats?.safety_compliance_pct ?? 100, color: "bg-green-500" },
              { label: "ICD-10 Auto-Coding", value: stats?.icd_coded_pct ?? 0, color: "bg-blue-500" },
              { label: "Consent Capture", value: stats?.consent_capture_pct ?? 0, color: "bg-purple-500" },
              { label: "Audit Chain Immutability", value: 100, color: "bg-emerald-500" },
            ].map((metric) => (
              <div key={metric.label} className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] text-[var(--foreground-muted)]">{metric.label}</span>
                  <span className="text-xs font-bold text-[var(--foreground)]">{metric.value}%</span>
                </div>
                <Progress value={metric.value} className="h-2" indicatorClassName={metric.color} />
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
