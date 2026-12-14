"use client";

import React, { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import { FlaskConical, Globe, BarChart3, Database, TrendingUp, MapPin, Loader2, RefreshCw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";

interface ResearchDashboardClientProps {
  user?: { id: string; name: string; email: string; role: string };
  view?: "overview" | "epidemiology" | "cases" | "analytics" | string;
  workspaces?: unknown;
}

interface ResearchPayload {
  totalCases?: number;
  uniqueIcdCodes?: number;
  activeClusters?: number;
  topConditions?: Array<{ condition: string; count: number; pct: number }>;
  epidemiologyFactors?: Array<{ factor: string; adjustment: string; color?: string }>;
}

export function ResearchDashboardClient({ user, view = "overview" }: ResearchDashboardClientProps) {
  const [data, setData] = useState<ResearchPayload | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadResearch = useCallback(async () => {
    setError(null);
    setIsLoading(true);
    try {
      const res = await fetch("/api/research", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        summary?: { totalCases?: number; uniqueIcdCodes?: number; activeClusters?: number };
        topConditions?: Array<{ condition: string; count: number; pct?: number }>;
        epidemiologyFactors?: Array<{ factor: string; adjustment: string; color?: string }>;
      };
      const maxCount = Math.max(1, ...(json.topConditions ?? []).map((c) => c.count));
      setData({
        totalCases: json.summary?.totalCases ?? 0,
        uniqueIcdCodes: json.summary?.uniqueIcdCodes ?? 0,
        activeClusters: json.summary?.activeClusters ?? 0,
        topConditions: (json.topConditions ?? []).map((c) => ({
          condition: c.condition,
          count: c.count,
          pct: c.pct ?? Math.round((c.count / maxCount) * 100),
        })),
        epidemiologyFactors: json.epidemiologyFactors ?? [],
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load research cohort.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadResearch();
  }, [loadResearch]);

  const titleByView: Record<string, string> = {
    overview: "Research Insights",
    epidemiology: "Epidemiology Surveillance",
    cases: "De-Identified Case Cohort",
    analytics: "Population Health Analytics",
  };

  return (
    <div className="p-6 space-y-6 max-w-6xl mx-auto">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[var(--foreground)]">{titleByView[view] ?? "Research Insights"}</h1>
          <p className="text-sm text-[var(--foreground-muted)] mt-0.5">
            Signed in as {user?.name ?? "Researcher"} · Anonymized population health aggregates
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => void loadResearch()} className="gap-1.5 text-xs">
          <RefreshCw className="w-3.5 h-3.5" />
          Refresh
        </Button>
      </div>

      {/* Privacy notice */}
      <div className="flex items-center gap-3 p-3 rounded-lg bg-green-500/10 border border-green-500/25">
        <div className="w-6 h-6 flex items-center justify-center rounded-full bg-green-500/20">
          <Database className="w-3 h-3 text-green-400" />
        </div>
        <div>
          <p className="text-xs font-medium text-green-300">De-Identified Aggregate Access</p>
          <p className="text-[10px] text-[var(--foreground-muted)]">
            Patient identifiers (name, phone, DOB, ABHA ID) are excluded from research queries.
          </p>
        </div>
        <Badge variant="success" className="ml-auto text-[9px] shrink-0">
          De-Identified Synthetic Cohort
        </Badge>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-red-500/30 bg-red-500/10 flex items-center justify-between text-xs text-red-300">
          <span>{error}</span>
          <Button size="sm" variant="outline" onClick={() => void loadResearch()}>Retry</Button>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: "Total Cases", value: isLoading ? "—" : String(data?.totalCases ?? 0), delta: "De-identified", icon: Database },
          { label: "Disease Clusters", value: isLoading ? "—" : String(data?.activeClusters ?? 0), delta: "Active tracking", icon: Globe },
          { label: "ICD Codes Mapped", value: isLoading ? "—" : String(data?.uniqueIcdCodes ?? 0), delta: "Unique codes", icon: FlaskConical },
          { label: "Epidemiology Factors", value: isLoading ? "—" : String(data?.epidemiologyFactors?.length ?? 0), delta: "Active signals", icon: MapPin },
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
                    <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-blue-500/10">
                      <Icon className="w-4 h-4 text-blue-400" />
                    </div>
                  </div>
                </CardContent>
              </Card>
            </motion.div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-blue-400" />
              Top Conditions
              <Badge variant="secondary" className="ml-auto text-[9px]">Cohort distribution</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {isLoading ? (
              <div className="py-8 flex items-center justify-center text-xs text-[var(--foreground-subtle)] gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading cohort distribution...
              </div>
            ) : !data?.topConditions?.length ? (
              <p className="text-xs text-[var(--foreground-subtle)] py-4">No coded conditions aggregated yet.</p>
            ) : (
              data.topConditions.map((item, i) => (
                <div key={i} className="space-y-1">
                  <div className="flex justify-between">
                    <span className="text-xs text-[var(--foreground-muted)]">{item.condition}</span>
                    <span className="text-[10px] text-[var(--foreground-subtle)]">{item.count.toLocaleString()} cases</span>
                  </div>
                  <Progress value={item.pct} className="h-1.5" indicatorClassName="bg-blue-500" />
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-amber-400" />
              Adaptive Epidemiology Model
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {!data?.epidemiologyFactors?.length ? (
              <p className="text-xs text-[var(--foreground-subtle)] py-4">
                Seasonal and regional epidemiology signals update as cases are sealed.
              </p>
            ) : (
              data.epidemiologyFactors.map((f, i) => (
                <div key={i} className="flex items-start gap-2">
                  <div className="w-1.5 h-1.5 rounded-full bg-[var(--foreground-subtle)] mt-1.5 shrink-0" />
                  <div className="flex-1">
                    <p className="text-xs text-[var(--foreground-muted)]">{f.factor}</p>
                    <p className={`text-[10px] font-medium ${f.color ?? "text-blue-400"}`}>{f.adjustment}</p>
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
