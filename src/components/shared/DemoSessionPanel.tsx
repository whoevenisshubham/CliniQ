"use client";

import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw, ShieldCheck, Clock, AlertTriangle } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface DemoSessionState {
  isolated: boolean;
  demo: boolean;
  sessionId?: string;
  workspaceId?: string | null;
  expiresAt?: string;
  idleExpiresAt?: string;
}

interface DemoSessionPanelProps {
  email: string;
  variant?: "compact" | "card";
}

function formatExpiry(iso?: string): string {
  if (!iso) return "Active";
  const ms = Date.parse(iso) - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return "Expiring soon";
  const mins = Math.ceil(ms / 60_000);
  if (mins < 60) return `${mins}m left`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return `${hrs}h ${rem}m left`;
}

export function DemoSessionPanel({ email, variant = "card" }: DemoSessionPanelProps) {
  const isDemo = email.toLowerCase().endsWith("@cliniq.demo");
  const [session, setSession] = useState<DemoSessionState | null>(null);
  const [open, setOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadSession = useCallback(async () => {
    if (!isDemo) return;
    try {
      const res = await fetch("/api/demo/session", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as DemoSessionState;
      setSession(data);
    } catch {
      // Non-blocking status check
    }
  }, [isDemo]);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  if (!isDemo) return null;

  const handleReset = async () => {
    setResetting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/demo/session", { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as DemoSessionState & {
        error?: { message?: string; code?: string };
      };
      if (!res.ok) {
        setErrorMsg(
          body?.error?.message ??
            (res.status === 409
              ? "Cannot reset sandbox while a consultation or job is active."
              : "Unable to reset demo sandbox right now.")
        );
        return;
      }
      setSession({
        isolated: true,
        demo: true,
        sessionId: body.sessionId,
        workspaceId: body.workspaceId,
        expiresAt: body.expiresAt,
        idleExpiresAt: body.idleExpiresAt,
      });
      setConfirmReset(false);
      setStatusMsg("Fresh isolated demo sandbox created.");
      window.location.reload();
    } catch {
      setErrorMsg("Network error while resetting demo sandbox.");
    } finally {
      setResetting(false);
    }
  };

  if (variant === "compact") {
    return (
      <div className="relative">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          data-testid="demo-sandbox-pill"
          className="hidden sm:inline-flex items-center gap-1.5 h-8 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15 transition-colors"
          title="Isolated Demo Sandbox Status"
        >
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
          <span>Sandbox</span>
          {session?.workspaceId && (
            <span className="font-mono text-[10px] opacity-80">
              {session.workspaceId.slice(0, 6)}
            </span>
          )}
        </button>

        {open && (
          <div
            data-testid="demo-sandbox-popover"
            className="absolute right-0 mt-2 w-80 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-xl z-50 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--foreground)]">
                <ShieldCheck className="w-4 h-4 text-emerald-500" />
                Isolated Demo Sandbox
              </div>
              <Badge variant="outline" className="text-[10px] font-mono">
                {session?.workspaceId ? session.workspaceId.slice(0, 8) : "loading"}
              </Badge>
            </div>

            <p className="text-[11px] text-[var(--foreground-muted)] leading-relaxed">
              Your session runs in an isolated synthetic workspace. Changes made here are never visible to other visitors.
            </p>

            <div className="grid grid-cols-2 gap-2 rounded-lg bg-[var(--background-secondary)] p-2.5 text-[11px]">
              <div>
                <span className="text-[var(--foreground-subtle)] block">Session TTL</span>
                <span className="font-medium text-[var(--foreground)] inline-flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  {formatExpiry(session?.expiresAt)}
                </span>
              </div>
              <div>
                <span className="text-[var(--foreground-subtle)] block">Idle Timeout</span>
                <span className="font-medium text-[var(--foreground)]">
                  {formatExpiry(session?.idleExpiresAt)}
                </span>
              </div>
            </div>

            {errorMsg && (
              <div className="flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-700 dark:text-amber-300">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            {statusMsg && (
              <p className="text-[11px] text-emerald-600 dark:text-emerald-400">{statusMsg}</p>
            )}

            {!confirmReset ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="w-full text-xs"
                onClick={() => setConfirmReset(true)}
                data-testid="demo-reset-trigger"
              >
                <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
                Reset Demo Sandbox
              </Button>
            ) : (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  className="flex-1 text-xs"
                  disabled={resetting}
                  onClick={() => void handleReset()}
                  data-testid="demo-reset-confirm"
                >
                  {resetting ? "Resetting..." : "Confirm Reset"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-xs"
                  disabled={resetting}
                  onClick={() => setConfirmReset(false)}
                >
                  Cancel
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <Card data-testid="demo-session-card">
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2 text-base">
          <span className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
            Isolated Demo Session
          </span>
          <Badge variant="outline" className="font-mono text-xs">
            {session?.workspaceId ? `WS ${session.workspaceId.slice(0, 8)}` : "Active"}
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-xs">
        <p className="text-[var(--foreground-muted)] leading-relaxed">
          You are signed into a synthetic demo account. This browser session is pinned to a private sandbox workspace so edits, queue updates, and drafts stay isolated from other concurrent visitors.
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 rounded-lg border border-[var(--border)] bg-[var(--background-secondary)] p-3">
          <div>
            <span className="text-[var(--foreground-subtle)] block">Sandbox ID</span>
            <span className="font-mono text-[var(--foreground)]">
              {session?.sessionId ? session.sessionId.slice(0, 8) : "—"}
            </span>
          </div>
          <div>
            <span className="text-[var(--foreground-subtle)] block">Session Expiry</span>
            <span className="font-medium text-[var(--foreground)]">
              {formatExpiry(session?.expiresAt)}
            </span>
          </div>
          <div>
            <span className="text-[var(--foreground-subtle)] block">Idle Window</span>
            <span className="font-medium text-[var(--foreground)]">
              {formatExpiry(session?.idleExpiresAt)}
            </span>
          </div>
        </div>

        {errorMsg && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-amber-700 dark:text-amber-300">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {statusMsg && (
          <p className="text-emerald-600 dark:text-emerald-400 font-medium">{statusMsg}</p>
        )}

        <div className="flex items-center gap-2 pt-1">
          {!confirmReset ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setConfirmReset(true)}
              data-testid="demo-reset-trigger"
            >
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" />
              Reset Demo Sandbox
            </Button>
          ) : (
            <>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={resetting}
                onClick={() => void handleReset()}
                data-testid="demo-reset-confirm"
              >
                {resetting ? "Resetting..." : "Confirm New Sandbox"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={resetting}
                onClick={() => setConfirmReset(false)}
              >
                Cancel
              </Button>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
