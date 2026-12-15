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

type DemoTab = "scribe" | "twin" | "rag" | "seal";

const TABS: Array<{ id: DemoTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "scribe", label: "3-Agent Scribe", icon: Mic },
  { id: "twin", label: "Digital Twin", icon: Activity },
  { id: "rag", label: "Hybrid RAG Jump", icon: FileSearch },
  { id: "seal", label: "Jan Aushadhi & QR", icon: QrCode },
];

export function LandingShowcase() {
  const [activeTab, setActiveTab] = useState<DemoTab>("scribe");

  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl overflow-hidden">
      {/* Window chrome */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[var(--border)] bg-[var(--background-secondary)]">
        <div className="flex items-center gap-2">
          <span className="flex gap-1.5" aria-hidden="true">
            <span className="w-2.5 h-2.5 rounded-full bg-red-400/70" />
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400/70" />
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400/70" />
          </span>
          <span className="ml-2 text-[11px] font-mono text-[var(--foreground-muted)]">
            cliniq-workspace.preview
          </span>
        </div>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
          Synthetic Preview
        </span>
      </div>

      {/* Tab strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 border-b border-[var(--border)] bg-[var(--surface-elevated)]/60">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-medium transition-colors border-b-2 ${
                isActive
                  ? "border-[var(--primary)] text-[var(--primary)] bg-[var(--surface)]"
                  : "border-transparent text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Showcase viewport */}
      <div className="p-5 min-h-[340px] flex flex-col justify-between">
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
              {/* 3-Agent orchestration pills */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-500/25">
                  <Sparkles className="w-3 h-3" /> 1. Scribe · Delta Ops
                </span>
                <span className="text-[var(--foreground-subtle)] text-xs">→</span>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-red-500/10 text-red-700 dark:text-red-300 border border-red-500/25">
                  <ShieldAlert className="w-3 h-3" /> 2. Safety Guard · 1 Conflict
                </span>
                <span className="text-[var(--foreground-subtle)] text-xs">→</span>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
                  <Languages className="w-3 h-3" /> 3. Hinglish Summary Ready
                </span>
              </div>

              {/* Utterance */}
              <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--background-secondary)] space-y-1.5">
                <div className="flex items-center justify-between text-[10px] font-mono text-[var(--foreground-subtle)]">
                  <span>SEGMENT #04 · DEEPGRAM NOVA-3 (MULTI)</span>
                  <span className="text-[var(--primary)]">Live SSE Stream</span>
                </div>
                <p className="text-xs leading-relaxed text-[var(--foreground)]">
                  “Patient ko 3 din se 101°F bukhar aur dry cough hai. Penicillin allergy note karna, Amoxicillin avoid karke Azithromycin 500 mg OD 5 days dena.”
                </p>
              </div>

              {/* Structured diff cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--background)] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                      EMR Delta & Locks
                    </span>
                    <span className="inline-flex items-center gap-1 text-[10px] text-amber-700 dark:text-amber-300 font-medium">
                      <Lock className="w-2.5 h-2.5" /> Clinician Locked
                    </span>
                  </div>
                  <div className="space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--foreground-muted)]">Temperature</span>
                      <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">101.0 °F</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--foreground-muted)]">Medication</span>
                      <span className="font-medium text-[var(--foreground)]">Azithromycin 500 mg OD × 5d</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--foreground-muted)]">ICD-10-CM</span>
                      <span className="font-mono text-[var(--primary)]">J06.9 Acute URI</span>
                    </div>
                  </div>
                </div>

                <div className="p-3 rounded-xl border border-red-500/30 bg-red-500/5 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-red-700 dark:text-red-300">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    Cross-Reactivity Guard
                  </div>
                  <p className="text-[11px] leading-relaxed text-[var(--foreground-muted)]">
                    Blocked Beta-Lactam class (<strong className="text-[var(--foreground)]">Amoxicillin</strong>) due to documented Penicillin hypersensitivity. Alternative macrolide verified.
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
                  <p className="text-[11px] text-[var(--foreground-muted)]">Synthesized across approved encounters, vitals & family tree</p>
                </div>
                <span className="px-2 py-0.5 rounded-md text-[10px] font-mono border border-[var(--border)] text-[var(--foreground-muted)]">
                  3M · 6M · 1Y
                </span>
              </div>

              {/* Sparkline bars */}
              <div className="p-3.5 rounded-xl border border-[var(--border)] bg-[var(--background)] space-y-3">
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="p-2 rounded-lg bg-[var(--surface-elevated)]">
                    <p className="text-[10px] text-[var(--foreground-subtle)]">Latest BP</p>
                    <p className="text-sm font-bold text-[var(--foreground)]">124 / 80</p>
                    <p className="text-[10px] text-emerald-700 dark:text-emerald-300">-6 mmHg vs Apr</p>
                  </div>
                  <div className="p-2 rounded-lg bg-[var(--surface-elevated)]">
                    <p className="text-[10px] text-[var(--foreground-subtle)]">HbA1c Trend</p>
                    <p className="text-sm font-bold text-[var(--foreground)]">6.4 %</p>
                    <p className="text-[10px] text-emerald-700 dark:text-emerald-300">Controlled</p>
                  </div>
                  <div className="p-2 rounded-lg bg-[var(--surface-elevated)]">
                    <p className="text-[10px] text-[var(--foreground-subtle)]">Adherence</p>
                    <p className="text-sm font-bold text-[var(--foreground)]">93 %</p>
                    <p className="text-[10px] text-[var(--primary)]">14-day streak</p>
                  </div>
                </div>
                <div className="flex items-end gap-2 h-14 pt-2 px-1" aria-hidden="true">
                  {[44, 52, 48, 64, 58, 72, 68, 82, 79, 88].map((h, i) => (
                    <div key={i} className="flex-1 flex flex-col items-center gap-1">
                      <div
                        className="w-full rounded-t bg-[var(--primary)]/75"
                        style={{ height: `${Math.round(h * 0.55)}px` }}
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--background-secondary)] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <GitBranch className="w-4 h-4 text-[var(--primary)] shrink-0" />
                  <div>
                    <p className="text-xs font-medium text-[var(--foreground)]">4-Generation Family Health Graph</p>
                    <p className="text-[11px] text-[var(--foreground-muted)]">Highlights maternal Type-2 Diabetes & cardiovascular heritability markers</p>
                  </div>
                </div>
                <span className="text-[10px] font-mono text-[var(--primary)] shrink-0">Active Link</span>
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
              <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--background-secondary)]">
                <p className="text-[10px] uppercase tracking-wider font-semibold text-[var(--foreground-subtle)] mb-1">
                  Patient Question
                </p>
                <p className="text-xs font-medium text-[var(--foreground)]">
                  “What was my fasting glucose on the lipid & glycemic lab report, and did my dose change?”
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                <div className="sm:col-span-3 p-3 rounded-xl border border-[var(--border)] bg-[var(--background)] space-y-2.5">
                  <p className="text-xs leading-relaxed text-[var(--foreground)]">
                    Your fasting plasma glucose improved to <strong className="text-[var(--primary)]">108 mg/dL</strong> alongside an HbA1c of <strong className="text-[var(--primary)]">6.4%</strong>{" "}
                    <span className="inline-block px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-700 dark:text-blue-300 font-mono text-[10px]">
                      [SRC-1 · p.2]
                    </span>
                    . Dr. Sharma kept Metformin 500 mg SR unchanged{" "}
                    <span className="inline-block px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-700 dark:text-blue-300 font-mono text-[10px]">
                      [SRC-2 · Approved Visit]
                    </span>
                    .
                  </p>
                </div>

                <div className="sm:col-span-2 p-3 rounded-xl border border-blue-500/30 bg-blue-500/5 space-y-1.5">
                  <p className="text-[10px] font-mono text-blue-700 dark:text-blue-300">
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
                <div className="p-3.5 rounded-xl border border-[var(--border)] bg-[var(--background)] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                      <IndianRupee className="w-3.5 h-3.5" /> Jan Aushadhi Optimizer
                    </span>
                    <span className="text-[10px] font-mono text-[var(--foreground-subtle)]">Live Sync</span>
                  </div>
                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between">
                      <span className="text-[var(--foreground-muted)]">Branded Strip</span>
                      <span className="line-through text-[var(--foreground-subtle)]">₹184</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--foreground-muted)]">PMBJP Generic</span>
                      <span className="font-bold text-emerald-700 dark:text-emerald-300">₹24 (Save 87%)</span>
                    </div>
                  </div>
                </div>

                <div className="p-3.5 rounded-xl border border-[var(--border)] bg-[var(--background)] space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground)]">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                    Immutable EMR Seal
                  </div>
                  <p className="text-[11px] font-mono break-all text-[var(--foreground-muted)] bg-[var(--surface-elevated)] p-2 rounded-lg">
                    sha256: 9f4e...b81c
                  </p>
                  <p className="text-[10px] text-[var(--foreground-subtle)]">
                    Trigger-locked `emr_versions` verified via zero-PHI public `/verify/[hash]` QR endpoint.
                  </p>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="mt-4 pt-3 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--foreground-muted)]">
          <span>Every module backed by Supabase PostgreSQL, RLS & real-time Broadcast</span>
          <a
            href="/login"
            className="inline-flex items-center gap-1 font-medium text-[var(--primary)] hover:underline"
          >
            Inspect live in app <ArrowUpRight className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    </div>
  );
}
