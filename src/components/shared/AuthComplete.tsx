"use client";

import { useEffect, useRef } from "react";
import { Loader2, ShieldCheck } from "lucide-react";
import { announceSessionChange, replaceSessionDocument } from "@/lib/client/session-events";

// The server derives target from the verified principal and exact return allowlist.
export function AuthComplete({ target }: { target: string }) {
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    announceSessionChange();
    replaceSessionDocument(target);
  }, [target]);

  return (
    <main className="min-h-screen flex items-center justify-center p-6 bg-[var(--background)] text-[var(--foreground)]">
      <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center shadow-xl space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-[var(--primary)]/15 border border-[var(--primary)]/30 mx-auto flex items-center justify-center">
          <ShieldCheck className="w-6 h-6 text-[var(--primary)]" />
        </div>
        <h1 className="text-xl font-bold">Sign-in confirmed</h1>
        <p className="text-sm text-[var(--foreground-muted)]">
          Opening your authorized CliniQ+ clinical workspace…
        </p>
        <div className="flex items-center justify-center gap-2 text-xs text-[var(--foreground-subtle)] pt-1">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>Synchronizing session & patient scope</span>
        </div>
        <div className="pt-2">
          <a
            href={target}
            className="inline-flex items-center justify-center px-4 py-2 rounded-lg bg-[var(--primary)] text-[var(--primary-foreground)] text-xs font-medium hover:bg-[var(--primary-hover)] transition-colors"
          >
            Continue to workspace
          </a>
        </div>
      </div>
    </main>
  );
}
