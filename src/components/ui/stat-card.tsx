"use client";

import React from "react";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { AnimatedNumber } from "./animated-number";

export type StatTone = "primary" | "safe" | "warning" | "critical" | "info" | "violet";

const TONE_MAP: Record<
  StatTone,
  { iconBg: string; iconText: string; badgeBg: string; sparkStroke: string }
> = {
  primary: {
    iconBg: "bg-[var(--primary-soft)] border-[var(--primary)]/20",
    iconText: "text-[var(--primary)]",
    badgeBg: "bg-[var(--primary-soft)] text-[var(--primary)]",
    sparkStroke: "var(--primary)",
  },
  safe: {
    iconBg: "bg-[var(--safe-bg)] border-[var(--safe-border)]",
    iconText: "text-[var(--safe)]",
    badgeBg: "bg-[var(--safe-bg)] text-[var(--safe)]",
    sparkStroke: "var(--safe)",
  },
  warning: {
    iconBg: "bg-[var(--warning-bg)] border-[var(--warning-border)]",
    iconText: "text-[var(--warning)]",
    badgeBg: "bg-[var(--warning-bg)] text-[var(--warning)]",
    sparkStroke: "var(--warning)",
  },
  critical: {
    iconBg: "bg-[var(--critical-bg)] border-[var(--critical-border)]",
    iconText: "text-[var(--critical)]",
    badgeBg: "bg-[var(--critical-bg)] text-[var(--critical)]",
    sparkStroke: "var(--critical)",
  },
  info: {
    iconBg: "bg-[var(--info-bg)] border-[var(--info-border)]",
    iconText: "text-[var(--info)]",
    badgeBg: "bg-[var(--info-bg)] text-[var(--info)]",
    sparkStroke: "var(--info)",
  },
  violet: {
    iconBg: "bg-violet-500/10 border-violet-500/25",
    iconText: "text-violet-600 dark:text-violet-400",
    badgeBg: "bg-violet-500/10 text-violet-600 dark:text-violet-400",
    sparkStroke: "#8b5cf6",
  },
};

interface StatCardProps {
  label: string;
  value: number | string;
  formatNumber?: (val: number) => string;
  sublabel?: string;
  delta?: string;
  icon: React.ComponentType<{ className?: string }>;
  tone?: StatTone;
  sparkline?: number[];
  loading?: boolean;
  index?: number;
  className?: string;
  onClick?: () => void;
}

export function StatCard({
  label,
  value,
  formatNumber,
  sublabel,
  delta,
  icon: Icon,
  tone = "primary",
  sparkline,
  loading = false,
  index = 0,
  className,
  onClick,
}: StatCardProps) {
  const palette = TONE_MAP[tone];

  const sparkPoints = React.useMemo(() => {
    if (!sparkline || sparkline.length < 2) return null;
    const min = Math.min(...sparkline);
    const max = Math.max(...sparkline);
    const range = Math.max(1, max - min);
    return sparkline
      .map((v, i) => {
        const x = (i / (sparkline.length - 1)) * 72;
        const y = 20 - ((v - min) / range) * 16;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  }, [sparkline]);

  const Wrapper = onClick ? "button" : "div";

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, delay: Math.min(index * 0.04, 0.2) }}
      className="h-full"
    >
      <Wrapper
        type={onClick ? "button" : undefined}
        onClick={onClick}
        className={cn(
          "group relative flex h-full w-full flex-col justify-between rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-left shadow-[var(--shadow-sm)] transition-all duration-200",
          onClick && "hover:border-[var(--primary)]/50 hover:shadow-[var(--shadow-md)] cursor-pointer",
          className
        )}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-medium uppercase tracking-wider text-[var(--foreground-subtle)] truncate">
              {label}
            </p>
            <div className="mt-1.5 flex items-baseline gap-2">
              {loading ? (
                <div className="h-7 w-20 rounded-md skeleton-shimmer" />
              ) : typeof value === "number" ? (
                <span className="text-2xl font-bold tracking-tight text-[var(--foreground)] tabular-clinical">
                  <AnimatedNumber value={value} format={formatNumber} />
                </span>
              ) : (
                <span className="text-2xl font-bold tracking-tight text-[var(--foreground)] tabular-clinical">
                  {value}
                </span>
              )}
              {delta && !loading && (
                <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold", palette.badgeBg)}>
                  {delta}
                </span>
              )}
            </div>
          </div>

          <div
            className={cn(
              "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-transform duration-200 group-hover:scale-105",
              palette.iconBg
            )}
          >
            <Icon className={cn("h-4 w-4", palette.iconText)} />
          </div>
        </div>

        {(sublabel || sparkPoints) && (
          <div className="mt-3 flex items-end justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
            <p className="text-[11px] text-[var(--foreground-muted)] truncate">
              {sublabel}
            </p>
            {sparkPoints && (
              <svg width="72" height="22" viewBox="0 0 72 22" className="shrink-0 overflow-visible" aria-hidden="true">
                <polyline
                  fill="none"
                  stroke={palette.sparkStroke}
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={sparkPoints}
                />
              </svg>
            )}
          </div>
        )}
      </Wrapper>
    </motion.div>
  );
}
