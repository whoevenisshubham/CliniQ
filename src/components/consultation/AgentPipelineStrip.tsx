"use client";

import React from "react";
import {
  CheckCircle2,
  Languages,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  AlertCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type AgentStageStatus = "idle" | "running" | "done" | "error";

export interface AgentStepState {
  status: AgentStageStatus;
  detail?: string;
}

interface AgentPipelineStripProps {
  scribe: AgentStepState;
  safety: AgentStepState;
  translator: AgentStepState;
  transportMode?: string;
  onRunManual?: () => void;
  disabled?: boolean;
}

function StagePill({
  label,
  icon,
  state,
}: {
  label: string;
  icon: React.ReactNode;
  state: AgentStepState;
}) {
  const tone =
    state.status === "running"
      ? "bg-[var(--info-bg)] border-[var(--info-border)] text-[var(--info)]"
      : state.status === "done"
      ? "bg-[var(--safe-bg)] border-[var(--safe-border)] text-[var(--safe)]"
      : state.status === "error"
      ? "bg-[var(--critical-bg)] border-[var(--critical-border)] text-[var(--critical)]"
      : "bg-[var(--background-secondary)] border-[var(--border)] text-[var(--foreground-subtle)]";

  return (
    <div
      title={state.detail || label}
      className={cn(
        "flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-medium transition-colors",
        tone
      )}
    >
      {state.status === "running" ? (
        <Loader2 className="w-3 h-3 animate-spin shrink-0" />
      ) : state.status === "done" ? (
        <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
      ) : state.status === "error" ? (
        <AlertCircle className="w-3 h-3 text-red-400 shrink-0" />
      ) : (
        <span className="shrink-0">{icon}</span>
      )}
      <span>{label}</span>
      {state.detail && state.status !== "idle" && (
        <span className="hidden xl:inline text-[10px] opacity-75 max-w-[140px] truncate">
          · {state.detail}
        </span>
      )}
    </div>
  );
}

export function AgentPipelineStrip({
  scribe,
  safety,
  translator,
  transportMode,
  onRunManual,
  disabled = false,
}: AgentPipelineStripProps) {
  const anyRunning =
    scribe.status === "running" ||
    safety.status === "running" ||
    translator.status === "running";

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 rounded-xl border border-[var(--border)] bg-[var(--card)]/70">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)] mr-1">
          3-Agent Pipeline
        </span>
        <StagePill
          label="1. Scribe"
          icon={<Sparkles className="w-3 h-3" />}
          state={scribe}
        />
        <span className="text-[var(--foreground-subtle)] text-xs">→</span>
        <StagePill
          label="2. Safety Guard"
          icon={<ShieldAlert className="w-3 h-3" />}
          state={safety}
        />
        <span className="text-[var(--foreground-subtle)] text-xs">→</span>
        <StagePill
          label="3. Translator"
          icon={<Languages className="w-3 h-3" />}
          state={translator}
        />
        {transportMode && transportMode !== "idle" && (
          <Badge variant="outline" className="text-[10px] font-mono">
            STT: {transportMode}
          </Badge>
        )}
      </div>

      {onRunManual && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled || anyRunning}
          onClick={onRunManual}
          className="gap-1.5 h-7 text-[11px]"
        >
          {anyRunning ? (
            <Loader2 className="w-3 h-3 animate-spin" />
          ) : (
            <RefreshCw className="w-3 h-3" />
          )}
          Run 3-Agent Sync
        </Button>
      )}
    </div>
  );
}
