"use client";

import React from "react";
import { GitBranch, Link2, Lock, Unlock, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { FieldProvenanceEntry, RevisionDiffEntry } from "@/lib/clinical/merge";
import { cn } from "@/lib/utils";

interface RevisionDiffDrawerProps {
  open: boolean;
  onClose: () => void;
  diffs: RevisionDiffEntry[];
  provenance: Record<string, FieldProvenanceEntry>;
  onHighlightSegments?: (segmentIds: string[]) => void;
  onUnlockField?: (field: string) => void;
}

const ACTION_STYLE: Record<
  RevisionDiffEntry["action"],
  { label: string; badgeClass: string }
> = {
  added: {
    label: "+ Added",
    badgeClass: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  },
  updated: {
    label: "~ Updated",
    badgeClass: "bg-blue-500/15 text-blue-300 border-blue-500/30",
  },
  skipped_locked: {
    label: "🔒 Locked",
    badgeClass: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  },
  removed: {
    label: "- Removed",
    badgeClass: "bg-red-500/15 text-red-300 border-red-500/30",
  },
};

export function RevisionDiffDrawer({
  open,
  onClose,
  diffs,
  provenance,
  onHighlightSegments,
  onUnlockField,
}: RevisionDiffDrawerProps) {
  if (!open) return null;

  const lockedFields = Object.entries(provenance).filter(
    ([, meta]) => meta?.lockedByClinician
  );

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[1px]">
      <div className="w-full max-w-md h-full bg-[var(--card)] border-l border-[var(--border)] flex flex-col shadow-2xl">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)]">
          <div className="flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-blue-400" />
            <div>
              <h3 className="text-sm font-semibold text-[var(--foreground)]">
                EMR Revision Diffs &amp; Locks
              </h3>
              <p className="text-[11px] text-[var(--foreground-subtle)]">
                Clinician edits lock fields automatically against AI overwrites
              </p>
            </div>
          </div>
          <Button type="button" size="icon-sm" variant="ghost" onClick={onClose}>
            <X className="w-4 h-4" />
          </Button>
        </div>

        {/* Locked fields section */}
        {lockedFields.length > 0 && (
          <div className="px-4 py-3 border-b border-[var(--border)] bg-amber-500/5 space-y-2">
            <p className="text-[11px] font-semibold text-amber-300 flex items-center gap-1.5">
              <Lock className="w-3 h-3" />
              Clinician-Locked Fields ({lockedFields.length})
            </p>
            <div className="flex flex-wrap gap-1.5">
              {lockedFields.map(([field]) => (
                <Badge
                  key={field}
                  className="text-[10px] gap-1.5 bg-amber-500/15 text-amber-200 border-amber-500/30"
                >
                  <span>{field.replaceAll("_", " ")}</span>
                  {onUnlockField && (
                    <button
                      type="button"
                      onClick={() => onUnlockField(field)}
                      title={`Unlock ${field} for AI updates`}
                      className="inline-flex items-center gap-0.5 text-amber-300 hover:text-white transition-colors"
                    >
                      <Unlock className="w-2.5 h-2.5" />
                      <span>Unlock</span>
                    </button>
                  )}
                </Badge>
              ))}
            </div>
          </div>
        )}

        <ScrollArea className="flex-1 p-4">
          {diffs.length === 0 ? (
            <div className="py-12 text-center text-xs text-[var(--foreground-subtle)]">
              No delta revisions recorded yet. Speak, type transcript notes, or run 3-Agent Sync.
            </div>
          ) : (
            <div className="space-y-2.5">
              {[...diffs].reverse().map((diff, idx) => {
                const style = ACTION_STYLE[diff.action] ?? ACTION_STYLE.updated;
                return (
                  <div
                    key={`${diff.at}-${diff.field}-${idx}`}
                    className="p-3 rounded-lg border border-[var(--border)] bg-[var(--background-secondary)] space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Badge className={cn("text-[10px]", style.badgeClass)}>
                        {style.label}
                      </Badge>
                      <span className="text-[10px] font-mono text-[var(--foreground-subtle)]">
                        {new Date(diff.at).toLocaleTimeString()}
                      </span>
                    </div>
                    <p className="text-xs font-medium text-[var(--foreground)] capitalize">
                      {(diff.field ?? "note").replaceAll("_", " ")}
                    </p>
                    <p className="text-[11px] text-[var(--foreground-muted)] leading-snug">
                      {diff.summary}
                    </p>
                    {diff.segmentIds && diff.segmentIds.length > 0 && onHighlightSegments && (
                      <button
                        type="button"
                        onClick={() => {
                          onHighlightSegments(diff.segmentIds);
                          onClose();
                        }}
                        className="inline-flex items-center gap-1 text-[10px] text-blue-400 hover:text-blue-300 transition-colors pt-0.5"
                      >
                        <Link2 className="w-3 h-3" />
                        Highlight source transcript ({diff.segmentIds.length})
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </ScrollArea>
      </div>
    </div>
  );
}
