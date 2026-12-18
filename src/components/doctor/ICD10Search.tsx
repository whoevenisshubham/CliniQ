"use client";

import React, { useEffect, useRef, useState } from "react";
import { Loader2, Plus, Search, Tag, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { IcdCode } from "@/lib/types";

interface ICD10SearchProps {
  selectedCodes: IcdCode[];
  onAdd: (code: IcdCode) => void;
  onRemove?: (code: string) => void;
  disabled?: boolean;
  className?: string;
}

export function ICD10Search({
  selectedCodes,
  onAdd,
  onRemove,
  disabled = false,
  className,
}: ICD10SearchProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Array<{ code: string; description: string }>>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (!open && trimmed.length === 0) return;

    const timer = setTimeout(async () => {
      setIsLoading(true);
      try {
        const res = await fetch(
          `/api/icd/search?q=${encodeURIComponent(trimmed)}&limit=10`
        );
        if (!res.ok) return;
        const json = (await res.json()) as {
          results?: Array<{ code: string; description: string }>;
        };
        setResults(json.results ?? []);
      } catch {
        // Non-fatal offline fallback
      } finally {
        setIsLoading(false);
      }
    }, 280);

    return () => clearTimeout(timer);
  }, [query, open]);

  const selectedSet = new Set(selectedCodes.map((c) => c.code));

  return (
    <div ref={containerRef} className={cn("space-y-2", className)}>
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-[var(--foreground-subtle)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          value={query}
          disabled={disabled}
          onFocus={() => setOpen(true)}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          placeholder="Search ICD-10 (e.g., R50.9, Dengue, Hypertension)..."
          className="w-full pl-8 pr-8 h-8 rounded-md text-xs bg-[var(--background-secondary)] border border-[var(--border)] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] outline-none focus:border-blue-500/50 disabled:opacity-50"
        />
        {isLoading && (
          <Loader2 className="w-3.5 h-3.5 text-blue-400 animate-spin absolute right-2.5 top-1/2 -translate-y-1/2" />
        )}

        {open && results.length > 0 && (
          <div className="absolute z-30 left-0 right-0 mt-1 max-h-52 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--card)] shadow-xl divide-y divide-[var(--border)]">
            {results.map((item) => {
              const alreadyAdded = selectedSet.has(item.code);
              return (
                <button
                  key={item.code}
                  type="button"
                  disabled={alreadyAdded || disabled}
                  onClick={() => {
                    onAdd({
                      code: item.code,
                      description: item.description,
                      confidence: 1,
                    });
                    setQuery("");
                    setOpen(false);
                  }}
                  className={cn(
                    "w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-xs transition-colors",
                    alreadyAdded
                      ? "opacity-50 cursor-not-allowed bg-[var(--background-secondary)]"
                      : "hover:bg-[var(--card-hover)]"
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-mono font-semibold text-blue-400 mr-2">
                      {item.code}
                    </span>
                    <span className="text-[var(--foreground)] truncate">
                      {item.description}
                    </span>
                  </div>
                  {!alreadyAdded && <Plus className="w-3.5 h-3.5 text-blue-400 shrink-0" />}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {selectedCodes.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectedCodes.map((c) => (
            <Badge
              key={c.code}
              className="text-[10px] gap-1 bg-blue-500/10 text-blue-300 border-blue-500/30 font-normal"
            >
              <Tag className="w-2.5 h-2.5 text-blue-400" />
              <span className="font-mono font-semibold">{c.code}</span>
              <span className="max-w-[180px] truncate">{c.description}</span>
              {onRemove && !disabled && (
                <button
                  type="button"
                  onClick={() => onRemove(c.code)}
                  className="ml-0.5 hover:text-red-400 transition-colors"
                  aria-label={`Remove ${c.code}`}
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              )}
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}
