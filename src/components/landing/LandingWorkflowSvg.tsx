"use client";

import React, { useState } from "react";
import { motion } from "framer-motion";
import { Cpu, Mic, QrCode, Radio, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";

interface FlowNode {
  id: string;
  step: string;
  title: string;
  tech: string;
  detail: string;
  icon: React.ComponentType<{ className?: string }>;
}

const FLOW_NODES: FlowNode[] = [
  {
    id: "intake",
    step: "01",
    title: "Queue & Triage Intake",
    tech: "Realtime Broadcast + SSE",
    detail: "Receptionist logs walk-ins and baseline vitals, broadcasting non-PHI state updates simultaneously to Doctor and Patient screens.",
    icon: Radio,
  },
  {
    id: "speech",
    step: "02",
    title: "Multi-Lang Speech Stream",
    tech: "Deepgram Nova-3 + Fallback",
    detail: "Bilingual Hinglish and English audio streams over WS/ephemeral tokens with automatic chunked fallback and offline IndexedDB protection.",
    icon: Mic,
  },
  {
    id: "agents",
    step: "03",
    title: "3-Agent SSE Synthesis",
    tech: "Scribe · Safety · Translator",
    detail: "Coalesced LLM deltas populate structured EMR fields while protecting clinician locks, scanning DDI allergies, and generating vernacular handouts.",
    icon: Cpu,
  },
  {
    id: "seal",
    step: "04",
    title: "Immutable Seal & QR Proof",
    tech: "PostgreSQL Trigger + SHA-256",
    detail: "Approval seals an immutable emr_versions row, links the audit hash chain, and generates a scannable zero-PHI /verify/[hash] QR code.",
    icon: QrCode,
  },
];

export function LandingWorkflowSvg() {
  const [selectedId, setSelectedId] = useState<string>("agents");
  const activeNode = FLOW_NODES.find((n) => n.id === selectedId) ?? FLOW_NODES[2];

  return (
    <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-8 shadow-[var(--shadow-md)] space-y-6">
      {/* Animated SVG architectural diagram */}
      <div className="relative overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--background-secondary)]/70 p-4 sm:p-6">
        <div className="flex items-center justify-between gap-2 pb-4 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2 text-xs font-mono text-[var(--foreground-muted)]">
            <ShieldCheck className="w-4 h-4 text-[var(--primary)]" />
            <span>CLINIQ+ DATA &amp; ENCOUNTER PIPELINE</span>
          </div>
          <span className="text-[11px] font-mono text-[var(--foreground-subtle)]">
            Click any node to inspect runtime contract
          </span>
        </div>

        {/* SVG Signal Bus behind nodes on desktop */}
        <div className="relative mt-6">
          <svg
            viewBox="0 0 920 40"
            className="hidden lg:block w-full h-10 mb-2 overflow-visible"
            aria-hidden="true"
          >
            <line
              x1="100"
              y1="20"
              x2="820"
              y2="20"
              stroke="var(--border-strong)"
              strokeWidth="2"
              strokeDasharray="6 6"
            />
            <motion.line
              x1="100"
              y1="20"
              x2="820"
              y2="20"
              stroke="var(--primary)"
              strokeWidth="2.5"
              strokeLinecap="round"
              initial={{ pathLength: 0.15, pathOffset: 0 }}
              animate={{ pathOffset: [0, 0.85] }}
              transition={{ duration: 3.2, repeat: Infinity, ease: "linear" }}
            />
            {[100, 340, 580, 820].map((cx, i) => {
              const isSelected = FLOW_NODES[i].id === selectedId;
              return (
                <g key={cx}>
                  <circle
                    cx={cx}
                    cy={20}
                    r={isSelected ? 9 : 6}
                    fill={isSelected ? "var(--primary)" : "var(--surface)"}
                    stroke="var(--primary)"
                    strokeWidth="2.5"
                  />
                </g>
              );
            })}
          </svg>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {FLOW_NODES.map((node) => {
              const Icon = node.icon;
              const isSelected = node.id === selectedId;
              return (
                <button
                  key={node.id}
                  type="button"
                  onClick={() => setSelectedId(node.id)}
                  aria-pressed={isSelected}
                  className={cn(
                    "group relative rounded-2xl border p-4 text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)]",
                    isSelected
                      ? "border-[var(--primary)] bg-[var(--surface)] shadow-[var(--shadow-md)] -translate-y-0.5"
                      : "border-[var(--border)] bg-[var(--surface)]/75 hover:border-[var(--border-strong)] hover:bg-[var(--surface)]"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={cn(
                        "inline-flex items-center justify-center w-8 h-8 rounded-xl border transition-colors",
                        isSelected
                          ? "bg-[var(--primary)] text-[var(--primary-foreground)] border-[var(--primary)]"
                          : "bg-[var(--primary-soft)] text-[var(--primary)] border-[var(--primary)]/20"
                      )}
                    >
                      <Icon className="w-4 h-4" />
                    </span>
                    <span className="text-[11px] font-mono font-semibold text-[var(--foreground-subtle)]">
                      STEP {node.step}
                    </span>
                  </div>
                  <h3 className="mt-3 text-sm font-bold text-[var(--foreground)]">{node.title}</h3>
                  <p className="mt-1 text-[11px] font-mono text-[var(--primary)]">{node.tech}</p>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Selected node inspector footer */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--background-secondary)]/50 px-5 py-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="rounded-md bg-[var(--primary-soft)] px-2 py-0.5 text-[10px] font-mono font-semibold text-[var(--primary)]">
              STAGE {activeNode.step} · {activeNode.tech}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-[var(--foreground-muted)] leading-relaxed max-w-3xl">
            {activeNode.detail}
          </p>
        </div>
      </div>
    </div>
  );
}
