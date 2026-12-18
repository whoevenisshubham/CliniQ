"use client";

import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Lightbulb, X } from "lucide-react";

interface ClinicalRadarProps {
  prompts: string[];
  onDismiss: (prompt: string) => void;
  onDismissAll?: () => void;
  onSelectPrompt?: (prompt: string) => void;
}

export function ClinicalRadar({
  prompts,
  onDismiss,
  onDismissAll,
  onSelectPrompt,
}: ClinicalRadarProps) {
  if (!prompts || prompts.length === 0) return null;

  return (
    <div className="rounded-2xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3.5 py-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Lightbulb className="w-3.5 h-3.5 text-[var(--warning)]" />
          <span className="text-[11px] font-semibold text-[var(--warning)]">
            Clinical Gap Radar ({prompts.length})
          </span>
        </div>
        {onDismissAll && prompts.length > 1 && (
          <button
            type="button"
            onClick={onDismissAll}
            className="text-[10px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] transition-colors"
          >
            Dismiss all
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5">
        <AnimatePresence initial={false}>
          {prompts.slice(0, 4).map((prompt) => (
            <motion.div
              key={prompt}
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.92 }}
              className="flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-full border border-[var(--warning-border)] bg-[var(--surface)] text-[11px] text-[var(--foreground)] shadow-[var(--shadow-xs)]"
            >
              <button
                type="button"
                onClick={() => onSelectPrompt?.(prompt)}
                className="text-left hover:text-[var(--warning)] transition-colors"
              >
                {prompt}
              </button>
              <button
                type="button"
                onClick={() => onDismiss(prompt)}
                title="Mark addressed"
                className="p-0.5 rounded-full hover:bg-[var(--safe-bg)] text-[var(--safe)] transition-colors"
              >
                <Check className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => onDismiss(prompt)}
                title="Dismiss"
                className="p-0.5 rounded-full hover:bg-[var(--critical-bg)] text-[var(--foreground-subtle)] hover:text-[var(--critical)] transition-colors"
              >
                <X className="w-3 h-3" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}
