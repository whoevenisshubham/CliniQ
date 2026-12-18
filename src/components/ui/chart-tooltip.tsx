"use client";

import React from "react";

interface TooltipEntry {
  name?: string;
  value?: string | number;
  color?: string;
  unit?: string;
}

export function ClinicalChartTooltip({
  active,
  payload,
  label,
  valueFormatter,
}: {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: string | number;
  valueFormatter?: (value: string | number, name?: string) => string;
}) {
  if (!active || !payload || payload.length === 0) return null;

  return (
    <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--surface-glass)] backdrop-blur-md px-3 py-2.5 shadow-[var(--shadow-md)] min-w-[140px]">
      {label !== undefined && (
        <p className="text-[11px] font-mono font-semibold text-[var(--foreground)] border-b border-[var(--border-subtle)] pb-1 mb-1.5">
          {String(label)}
        </p>
      )}
      <div className="space-y-1">
        {payload.map((entry, idx) => (
          <div key={idx} className="flex items-center justify-between gap-4 text-[11px]">
            <span className="flex items-center gap-1.5 text-[var(--foreground-muted)]">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: entry.color ?? "var(--primary)" }}
              />
              <span>{entry.name ?? "Value"}</span>
            </span>
            <span className="font-mono font-semibold text-[var(--foreground)] tabular-clinical">
              {valueFormatter && entry.value !== undefined
                ? valueFormatter(entry.value, entry.name)
                : `${entry.value ?? "—"}${entry.unit ?? ""}`}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
