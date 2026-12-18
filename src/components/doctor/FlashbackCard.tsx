"use client";

import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Calendar, Pin, Pill, Stethoscope, AlertTriangle, X, History } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export interface FlashbackVisit {
  date: string;
  patientName: string;
  chiefComplaint: string;
  bullets: string[];
  medications: string[];
  diagnosis: string[];
  urgencyFlag?: string;
}

interface FlashbackCardProps {
  patientName?: string;
  consultationId?: string;
  visitData?: FlashbackVisit | null;
}

const NOTE_COLORS = [
  { bg: "bg-amber-400/15", border: "border-amber-400/30", pin: "text-amber-400", text: "text-amber-200" },
  { bg: "bg-sky-400/15", border: "border-sky-400/30", pin: "text-sky-400", text: "text-sky-200" },
  { bg: "bg-violet-400/15", border: "border-violet-400/30", pin: "text-violet-400", text: "text-violet-200" },
  { bg: "bg-emerald-400/15", border: "border-emerald-400/30", pin: "text-emerald-400", text: "text-emerald-200" },
];

function colorForDate(dateStr: string) {
  let hash = 0;
  for (const ch of dateStr) hash = (hash * 31 + ch.charCodeAt(0)) & 0xffffffff;
  return NOTE_COLORS[Math.abs(hash) % NOTE_COLORS.length];
}

export function FlashbackCard({ patientName, visitData }: FlashbackCardProps) {
  const [dismissed, setDismissed] = useState(false);

  if (!visitData) {
    return (
      <div className="p-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-center space-y-1.5">
        <History className="w-5 h-5 text-[var(--foreground-subtle)] mx-auto" />
        <p className="text-xs font-medium text-[var(--foreground-muted)]">No Prior Visit Flashback</p>
        <p className="text-[11px] text-[var(--foreground-subtle)]">
          Approved visit summaries will appear here once a patient completes an encounter.
        </p>
      </div>
    );
  }

  const color = colorForDate(visitData.date || "visit");
  const displayPatient = patientName || visitData.patientName;

  return (
    <AnimatePresence>
      {!dismissed && (
        <motion.div
          initial={{ opacity: 0, y: -8, rotate: -0.8 }}
          animate={{ opacity: 1, y: 0, rotate: -0.4 }}
          exit={{ opacity: 0, scale: 0.9, rotate: 2 }}
          transition={{ type: "spring", stiffness: 280, damping: 22 }}
          className={cn("relative p-4 rounded-xl border shadow-lg space-y-3", color.bg, color.border)}
          style={{ boxShadow: "3px 4px 12px rgba(0,0,0,0.25)" }}
        >
          <div className="absolute -top-2.5 left-1/2 -translate-x-1/2">
            <Pin className={cn("w-4 h-4 rotate-45", color.pin)} />
          </div>

          <button
            onClick={() => setDismissed(true)}
            className="absolute top-2 right-2 text-[var(--foreground-subtle)] hover:text-[var(--foreground)] transition-colors"
            aria-label="Dismiss flashback"
          >
            <X className="w-3 h-3" />
          </button>

          <div className="flex items-center gap-2 pt-1">
            <Calendar className={cn("w-3.5 h-3.5 shrink-0", color.pin)} />
            <div>
              <p className={cn("text-[10px] font-bold uppercase tracking-wider", color.text)}>
                Last Visit Flashback
              </p>
              <p className="text-[10px] text-[var(--foreground-subtle)]">
                {displayPatient} · {visitData.date}
              </p>
            </div>
          </div>

          {visitData.chiefComplaint && (
            <p className="text-xs font-medium text-[var(--foreground)] leading-snug">
              &ldquo;{visitData.chiefComplaint}&rdquo;
            </p>
          )}

          {visitData.bullets.length > 0 && (
            <ul className="space-y-1">
              {visitData.bullets.slice(0, 3).map((b, idx) => (
                <li key={idx} className="text-[11px] text-[var(--foreground-muted)] flex items-start gap-1.5">
                  <span className="text-[var(--foreground-subtle)]">•</span>
                  <span>{typeof b === "string" ? b : JSON.stringify(b)}</span>
                </li>
              ))}
            </ul>
          )}

          {visitData.diagnosis.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {visitData.diagnosis.slice(0, 3).map((d, i) => (
                <Badge key={i} variant="secondary" className="text-[9px] gap-1">
                  <Stethoscope className="w-2.5 h-2.5" />
                  {typeof d === "string" ? d : JSON.stringify(d)}
                </Badge>
              ))}
            </div>
          )}

          {visitData.medications.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {visitData.medications.slice(0, 4).map((m, i) => {
                const label =
                  typeof m === "string"
                    ? m
                    : typeof m === "object" && m !== null
                    ? String((m as { name?: unknown }).name ?? JSON.stringify(m))
                    : String(m);
                return (
                  <Badge key={i} variant="outline" className="text-[9px] gap-1">
                    <Pill className="w-2.5 h-2.5 text-emerald-400" />
                    {label}
                  </Badge>
                );
              })}
            </div>
          )}

          {visitData.urgencyFlag && (
            <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30">
              <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0" />
              <span className="text-[10px] text-amber-200 font-medium">{visitData.urgencyFlag}</span>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
