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
    <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 px-3 py-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Lightbulb className="w-3.5 h-3.5 text-amber-400" />
          <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
            Clinical Gap Radar ({prompts.length})
          </span>
        </div>
        {onDismissAll && prompts.length > 1 && (
          <button
            type="button"
            onClick={onDismissAll}
            className="text-[10px] text-[var(--foreground-subtle)] hover:text-[var(--foreground)] transition-colors"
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
              className="flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-full border border-amber-500/30 bg-[var(--card)] text-[11px] text-[var(--foreground)]"
            >
              <button
                type="button"
                onClick={() => onSelectPrompt?.(prompt)}
                className="text-left hover:text-amber-300 transition-colors"
              >
                {prompt}
              </button>
              <button
                type="button"
                onClick={() => onDismiss(prompt)}
                title="Mark addressed"
                className="p-0.5 rounded-full hover:bg-emerald-500/20 text-emerald-400 transition-colors"
              >
                <Check className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => onDismiss(prompt)}
                title="Dismiss"
                className="p-0.5 rounded-full hover:bg-red-500/20 text-[var(--foreground-subtle)] hover:text-red-400 transition-colors"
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
