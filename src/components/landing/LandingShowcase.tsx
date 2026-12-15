"use client";

import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Sparkles,
  ShieldAlert,
  Languages,
  Lock,
  Activity,
  FileSearch,
  QrCode,
  CheckCircle2,
  ArrowUpRight,
  GitBranch,
  IndianRupee,
  Mic,
} from "lucide-react";
import { cn } from "@/lib/utils";

type DemoTab = "scribe" | "twin" | "rag" | "seal";

const TABS: Array<{ id: DemoTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "scribe", label: "3-Agent SSE", icon: Mic },
  { id: "twin", label: "Digital Twin", icon: Activity },
  { id: "rag", label: "RAG Jump", icon: FileSearch },
  { id: "seal", label: "Rx & QR", icon: QrCode },
];

export function LandingShowcase() {
  const [activeTab, setActiveTab] = useState<DemoTab>("scribe");
  const [highlightedField, setHighlightedField] = useState<"temp" | "med" | "icd">("med");

  return (
    <div className="gradient-border rounded-3xl shadow-[var(--shadow-lg)] overflow-hidden">
      {/* Window Chrome */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[var(--border)] bg-[var(--background-secondary)]">
        <div className="flex items-center gap-2">
          <span className="flex gap-1.5" aria-hidden="true">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500/75" />
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500/75" />
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500/75" />
          </span>
          <span className="ml-2 text-[11px] font-mono text-[var(--foreground-muted)]">
            cliniq-cockpit.live
          </span>
        </div>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-medium bg-[var(--safe-bg)] text-[var(--safe)] border border-[var(--safe-border)]">
          <span className="w-1.5 h-1.5 rounded-full bg-[var(--safe)] animate-pulse" />
          Interactive Preview · Synthetic
        </span>
      </div>

      {/* Animated Tab Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 border-b border-[var(--border)] bg-[var(--surface-elevated)]/65 p-1 gap-1">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                "relative flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors",
                isActive
                  ? "text-[var(--foreground)]"
                  : "text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
              )}
            >
              {isActive && (
                <motion.span
                  layoutId="landing-showcase-tab"
                  transition={{ type: "spring", stiffness: 420, damping: 32 }}
                  className="absolute inset-0 rounded-xl bg-[var(--surface)] border border-[var(--border)] shadow-[var(--shadow-xs)]"
                />
              )}
              <span className="relative z-10 inline-flex items-center gap-1.5 truncate">
                <Icon className={cn("w-3.5 h-3.5 shrink-0", isActive && "text-[var(--primary)]")} />
                <span className="truncate">{tab.label}</span>
              </span>
            </button>
          );
        })}
      </div>

      {/* Showcase Viewport */}
      <div className="p-5 min-h-[350px] flex flex-col justify-between bg-[var(--surface)]">
        <AnimatePresence mode="wait">
          {activeTab === "scribe" && (
            <motion.div
              key="scribe"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
              className="space-y-4"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[var(--info-bg)] text-[var(--info)] border border-[var(--info-border)]">
                  <Sparkles className="w-3 h-3" /> 1. Scribe · Delta Ops
                </span>
                <span className="text-[var(--foreground-subtle)] text-xs">→</span>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[var(--critical-bg)] text-[var(--critical)] border border-[var(--critical-border)]">
                  <ShieldAlert className="w-3 h-3" /> 2. Safety Guard · 1 Conflict
                </span>
                <span className="text-[var(--foreground-subtle)] text-xs">→</span>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[var(--safe-bg)] text-[var(--safe)] border border-[var(--safe-border)]">
                  <Languages className="w-3 h-3" /> 3. Hinglish Summary Ready
                </span>
              </div>

              {/* Provenance-linked utterance */}
              <div className="p-3.5 rounded-2xl border border-[var(--border)] bg-[var(--background-secondary)] space-y-2">
                <div className="flex items-center justify-between text-[10px] font-mono text-[var(--foreground-subtle)]">
                  <span>SEGMENT #04 · DEEPGRAM NOVA-3 (MULTI)</span>
                  <span className="text-[var(--primary)]">Click EMR row below to trace</span>
                </div>
                <p className="text-xs leading-relaxed text-[var(--foreground)]">
                  “Patient ko 3 din se{" "}
                  <mark
                    className={cn(
                      "rounded px-1 transition-colors",
                      highlightedField === "temp"
                        ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
                        : "bg-[var(--primary-soft)] text-[var(--foreground)]"
                    )}
                  >
                    101°F bukhar
                  </mark>{" "}
                  aur dry cough hai. Penicillin allergy note karna, Amoxicillin avoid karke{" "}
                  <mark
                    className={cn(
                      "rounded px-1 transition-colors",
                      highlightedField === "med"
                        ? "bg-[var(--primary)] text-[var(--primary-foreground)]"
                        : "bg-[var(--primary-soft)] text-[var(--foreground)]"
                    )}
                  >
                    Azithromycin 500 mg OD 5 days
                  </mark>{" "}
                  dena.”
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-2xl border border-[var(--border)] bg-[var(--background)] space-y-1.5">
                  <div className="flex items-center justify-between pb-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                      EMR Delta &amp; Provenance
                    </span>
                    <span className="inline-flex items-center gap-1 text-[10px] text-[var(--warning)] font-medium">
                      <Lock className="w-2.5 h-2.5" /> Clinician Lock
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setHighlightedField("temp")}
                    className={cn(
                      "w-full flex items-center justify-between text-xs px-2 py-1 rounded-lg transition-colors",
                      highlightedField === "temp" ? "bg-[var(--primary-soft)]" : "hover:bg-[var(--surface-elevated)]"
                    )}
                  >
                    <span className="text-[var(--foreground-muted)]">Temperature</span>
                    <span className="font-mono font-semibold text-[var(--safe)] tabular-clinical">101.0 °F</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setHighlightedField("med")}
                    className={cn(
                      "w-full flex items-center justify-between text-xs px-2 py-1 rounded-lg transition-colors",
                      highlightedField === "med" ? "bg-[var(--primary-soft)]" : "hover:bg-[var(--surface-elevated)]"
                    )}
                  >
                    <span className="text-[var(--foreground-muted)]">Medication</span>
                    <span className="font-medium text-[var(--foreground)]">Azithromycin 500 mg OD × 5d</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setHighlightedField("icd")}
                    className={cn(
                      "w-full flex items-center justify-between text-xs px-2 py-1 rounded-lg transition-colors",
                      highlightedField === "icd" ? "bg-[var(--primary-soft)]" : "hover:bg-[var(--surface-elevated)]"
                    )}
                  >
                    <span className="text-[var(--foreground-muted)]">ICD-10-CM</span>
                    <span className="font-mono text-[var(--primary)]">J06.9 Acute URI</span>
                  </button>
                </div>

                <div className="p-3.5 rounded-2xl border border-[var(--critical-border)] bg-[var(--critical-bg)] space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--critical)]">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    Cross-Reactivity Guard
                  </div>
                  <p className="text-[11px] leading-relaxed text-[var(--foreground-muted)]">
                    Flagged Beta-Lactam class (<strong className="text-[var(--foreground)]">Amoxicillin</strong>) due to documented Penicillin hypersensitivity. Safe macrolide retained.
                  </p>
                </div>
              </div>
            </motion.div>
          )}

          {activeTab === "twin" && (
            <motion.div
              key="twin"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
              className="space-y-4"
            >
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold text-[var(--foreground)]">Longitudinal Digital Twin · Priya Sharma</p>
                  <p className="text-[11px] text-[var(--foreground-muted)]">Synthesized across approved encounters, vitals &amp; family tree</p>
                </div>
                <span className="px-2 py-0.5 rounded-md text-[10px] font-mono border border-[var(--border)] text-[var(--foreground-muted)]">
                  3M · 6M · 1Y
                </span>
              </div>

              <div className="p-3.5 rounded-2xl border border-[var(--border)] bg-[var(--background)] space-y-3">
                <div className="grid grid-cols-3 gap-2.5 text-center">
                  <div className="p-2.5 rounded-xl bg-[var(--surface-elevated)]">
                    <p className="text-[10px] text-[var(--foreground-subtle)]">Latest BP</p>
                    <p className="text-sm font-bold text-[var(--foreground)] tabular-clinical">124 / 80</p>
                    <p className="text-[10px] text-[var(--safe)]">-6 mmHg trend</p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[var(--surface-elevated)]">
                    <p className="text-[10px] text-[var(--foreground-subtle)]">HbA1c</p>
                    <p className="text-sm font-bold text-[var(--foreground)] tabular-clinical">6.4 %</p>
                    <p className="text-[10px] text-[var(--safe)]">Controlled</p>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[var(--surface-elevated)]">
                    <p className="text-[10px] text-[var(--foreground-subtle)]">Adherence</p>
                    <p className="text-sm font-bold text-[var(--foreground)] tabular-clinical">93 %</p>
                    <p className="text-[10px] text-[var(--primary)]">14-day log</p>
                  </div>
                </div>
                <div className="flex items-end gap-2 h-14 pt-2 px-1" aria-hidden="true">
                  {[44, 52, 48, 64, 58, 72, 68, 82, 79, 88].map((h, i) => (
                    <div key={i} className="flex-1 flex flex-col items-center gap-1">
                      <div
                        className="w-full rounded-t-md bg-gradient-to-t from-[var(--primary)] to-[var(--accent)] opacity-85"
                        style={{ height: `${Math.round(h * 0.55)}px` }}
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-3 rounded-2xl border border-[var(--border)] bg-[var(--background-secondary)] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <GitBranch className="w-4 h-4 text-[var(--primary)] shrink-0" />
                  <div>
                    <p className="text-xs font-medium text-[var(--foreground)]">4-Generation Family Health Graph</p>
                    <p className="text-[11px] text-[var(--foreground-muted)]">Highlights maternal Type-2 Diabetes &amp; cardiovascular heritability</p>
                  </div>
                </div>
                <span className="text-[10px] font-mono text-[var(--primary)] shrink-0">Synthetic Sample</span>
              </div>
            </motion.div>
          )}

          {activeTab === "rag" && (
            <motion.div
              key="rag"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
              className="space-y-4"
            >
              <div className="p-3.5 rounded-2xl border border-[var(--border)] bg-[var(--background-secondary)]">
                <p className="text-[10px] uppercase tracking-wider font-semibold text-[var(--foreground-subtle)] mb-1">
                  Patient Question
                </p>
                <p className="text-xs font-medium text-[var(--foreground)]">
                  “What was my fasting glucose on the lipid &amp; glycemic lab report, and did my dose change?”
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                <div className="sm:col-span-3 p-3.5 rounded-2xl border border-[var(--border)] bg-[var(--background)] space-y-2.5">
                  <p className="text-xs leading-relaxed text-[var(--foreground)]">
                    Your fasting plasma glucose improved to <strong className="text-[var(--primary)]">108 mg/dL</strong> alongside HbA1c <strong className="text-[var(--primary)]">6.4%</strong>{" "}
                    <span className="inline-block px-1.5 py-0.5 rounded bg-[var(--info-bg)] text-[var(--info)] font-mono text-[10px]">
                      [SRC-1 · p.2]
                    </span>
                    . Dr. Sharma kept Metformin 500 mg SR unchanged{" "}
                    <span className="inline-block px-1.5 py-0.5 rounded bg-[var(--info-bg)] text-[var(--info)] font-mono text-[10px]">
                      [SRC-2 · Approved Visit]
                    </span>
                    .
                  </p>
                </div>

                <div className="sm:col-span-2 p-3.5 rounded-2xl border border-[var(--info-border)] bg-[var(--info-bg)] space-y-1.5">
                  <p className="text-[10px] font-mono text-[var(--info)]">
                    PDF.JS PAGE JUMP · P.2
                  </p>
                  <p className="text-[11px] leading-relaxed text-[var(--foreground-muted)] border-l-2 border-[var(--primary)] pl-2">
                    “Fasting Blood Sugar: 108 mg/dL (Ref 70–100) · HbA1c: 6.4% (Target &lt; 6.5%)”
                  </p>
                </div>
              </div>
            </motion.div>
          )}

          {activeTab === "seal" && (
            <motion.div
              key="seal"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
              className="space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-2xl border border-[var(--border)] bg-[var(--background)] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--safe)]">
                      <IndianRupee className="w-3.5 h-3.5" /> Jan Aushadhi Optimizer
                    </span>
                    <span className="text-[10px] font-mono text-[var(--foreground-subtle)]">Reference Catalog</span>
                  </div>
                  <div className="space-y-1.5 text-xs tabular-clinical">
                    <div className="flex justify-between">
                      <span className="text-[var(--foreground-muted)]">Branded Strip</span>
                      <span className="line-through text-[var(--foreground-subtle)]">₹184</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--foreground-muted)]">PMBJP Generic</span>
                      <span className="font-bold text-[var(--safe)]">₹24 (Save 87%)</span>
                    </div>
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl border border-[var(--border)] bg-[var(--background)] space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground)]">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[var(--safe)]" />
                    Immutable EMR Seal
                  </div>
                  <p className="text-[11px] font-mono break-all text-[var(--foreground-muted)] bg-[var(--surface-elevated)] p-2 rounded-xl">
                    sha256: 9f4e...b81c
                  </p>
                  <p className="text-[10px] text-[var(--foreground-subtle)]">
                    Trigger-locked `emr_versions` verified via zero-PHI `/verify/[hash]` QR endpoint.
                  </p>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="mt-4 pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--foreground-muted)]">
          <span>Every view connects to Supabase PostgreSQL, RLS &amp; Realtime Broadcast</span>
          <a
            href="/login"
            className="inline-flex items-center gap-1 font-semibold text-[var(--primary)] hover:underline"
          >
            Inspect live in app <ArrowUpRight className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    </div>
  );
}
