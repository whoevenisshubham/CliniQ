"use client";

import { useEffect, useRef, useState } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase";

export type ClinicRealtimeMode = "idle" | "broadcast" | "polling" | "auth_required";

export interface ClinicRefreshResult {
  ok: boolean;
  status?: number;
}

export interface ClinicRefreshContext {
  signal: AbortSignal;
}

interface UseClinicRealtimeOptions {
  workspaceId?: string | null;
  enabled?: boolean;
  debounceMs?: number;
  basePollMs?: number;
  maxPollMs?: number;
  onRefresh: (
    ctx?: ClinicRefreshContext
  ) => void | ClinicRefreshResult | Promise<void | ClinicRefreshResult>;
}

const POLL_BASE_MS = 6_000;
const POLL_MAX_MS = 30_000;

function withJitter(ms: number): number {
  const factor = 0.85 + Math.random() * 0.3;
  return Math.round(ms * factor);
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "AbortError" || err.message.toLowerCase().includes("aborted"))
  );
}

function extractStatus(errOrResult: unknown): number | undefined {
  if (!errOrResult || typeof errOrResult !== "object") return undefined;
  const candidate = errOrResult as { status?: unknown; code?: unknown; message?: unknown };
  if (typeof candidate.status === "number") return candidate.status;
  if (typeof candidate.message === "string") {
    const match = /\bHTTP\s+(401|403)\b/i.exec(candidate.message);
    if (match) return Number(match[1]);
  }
  return undefined;
}

/**
 * Subscribes to non-PHI clinic queue notifications via:
 * 1. Private Supabase Realtime Broadcast (`clinic-queue:{workspaceId}`, `config: { private: true }`)
 * 2. Bounded, visibility-aware authenticated polling fallback with exponential backoff on transient
 *    errors and immediate stop on 401/403 authentication expiry across BOTH Broadcast and polling.
 */
export function useClinicRealtime({
  workspaceId,
  enabled = true,
  debounceMs = 250,
  basePollMs = POLL_BASE_MS,
  maxPollMs = POLL_MAX_MS,
  onRefresh,
}: UseClinicRealtimeOptions) {
  const [mode, setMode] = useState<ClinicRealtimeMode>("idle");
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);
  const onRefreshRef = useRef(onRefresh);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    let cancelled = false;

    if (!enabled) {
      queueMicrotask(() => {
        if (!cancelled) setMode("idle");
      });
      return () => {
        cancelled = true;
      };
    }

    let authRequired = false;
    let broadcastSubscribed = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let pollDelayMs = basePollMs;
    let pollInFlight = false;
    let pollingActive = false;
    let activeAbort: AbortController | null = null;
    let broadcastChannel: ReturnType<ReturnType<typeof getSupabaseBrowserClient>["channel"]> | null =
      null;

    // Reset stale auth/connection state cleanly when re-enabling or switching workspaces.
    queueMicrotask(() => {
      if (!cancelled && !authRequired && !broadcastSubscribed && !pollingActive) {
        setMode("idle");
      }
    });

    const cleanupChannel = () => {
      if (!broadcastChannel) return;
      const ch = broadcastChannel;
      broadcastChannel = null;
      try {
        const sb = getSupabaseBrowserClient();
        void sb.removeChannel(ch);
      } catch {
        // Ignore cleanup errors
      }
    };

    const clearAllTimers = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (fallbackTimer) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
    };

    const stopForAuth = () => {
      if (cancelled || authRequired) return;
      authRequired = true;
      pollingActive = false;
      broadcastSubscribed = false;
      clearAllTimers();
      activeAbort?.abort();
      activeAbort = null;
      cleanupChannel();
      setMode("auth_required");
    };

    const executeRefresh = async (): Promise<"ok" | "transient_error" | "auth_required" | "aborted"> => {
      if (cancelled || authRequired) return "aborted";
      activeAbort?.abort();
      const controller = new AbortController();
      activeAbort = controller;

      try {
        const outcome = await onRefreshRef.current({ signal: controller.signal });
        if (cancelled || controller.signal.aborted) return "aborted";

        if (outcome && typeof outcome === "object" && outcome.ok === false) {
          if (outcome.status === 401 || outcome.status === 403) {
            return "auth_required";
          }
          return "transient_error";
        }
        return "ok";
      } catch (err) {
        if (cancelled || controller.signal.aborted || isAbortError(err)) {
          return "aborted";
        }
        const status = extractStatus(err);
        if (status === 401 || status === 403) {
          return "auth_required";
        }
        return "transient_error";
      } finally {
        if (activeAbort === controller) {
          activeAbort = null;
        }
      }
    };

    /** Centralized outcome handler shared across both Broadcast and polling refresh triggers. */
    const applyRefreshOutcome = (
      result: "ok" | "transient_error" | "auth_required" | "aborted",
      source: "broadcast" | "poll"
    ): boolean => {
      if (cancelled || authRequired) return false;
      if (result === "aborted") return false;

      if (result === "auth_required") {
        stopForAuth();
        return false;
      }

      if (result === "ok") {
        if (source === "poll") {
          pollDelayMs = basePollMs;
        }
        setLastEventAt(new Date().toISOString());
        return true;
      }

      // Transient error (server 5xx or thrown network failure):
      // Broadcast stays subscribed cleanly; polling applies bounded exponential backoff.
      if (source === "poll") {
        pollDelayMs = Math.min(maxPollMs, Math.max(basePollMs, Math.round(pollDelayMs * 1.5)));
      }
      return false;
    };

    const triggerRefresh = () => {
      if (cancelled || authRequired) return;
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        if (cancelled || authRequired) return;
        void executeRefresh().then((result) => {
          applyRefreshOutcome(result, "broadcast");
        });
      }, debounceMs);
    };

    const scheduleNextPoll = () => {
      if (cancelled || authRequired || !pollingActive || broadcastSubscribed) return;
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      pollTimer = setTimeout(() => {
        pollTimer = null;
        if (cancelled || authRequired || !pollingActive || broadcastSubscribed) return;
        if (pollInFlight) {
          scheduleNextPoll();
          return;
        }
        pollInFlight = true;
        void executeRefresh()
          .then((result) => {
            applyRefreshOutcome(result, "poll");
          })
          .finally(() => {
            pollInFlight = false;
            if (!cancelled && !authRequired && pollingActive && !broadcastSubscribed) {
              scheduleNextPoll();
            }
          });
      }, withJitter(pollDelayMs));
    };

    const startPollingFallback = () => {
      if (cancelled || authRequired || pollingActive || broadcastSubscribed) return;
      pollingActive = true;
      pollDelayMs = basePollMs;
      setMode("polling");
      scheduleNextPoll();
    };

    const onVisibilityChange = () => {
      if (cancelled || authRequired || !pollingActive || broadcastSubscribed) return;
      if (document.visibilityState === "visible") {
        pollDelayMs = basePollMs;
        if (!pollInFlight) {
          scheduleNextPoll();
        }
      } else if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }

    const hasBrowserSupabase =
      Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL) &&
      Boolean(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) &&
      Boolean(workspaceId);

    if (hasBrowserSupabase && workspaceId) {
      try {
        const sb = getSupabaseBrowserClient();
        const ch = sb
          .channel(`clinic-queue:${workspaceId}`, {
            config: { private: true },
          })
          .on("broadcast", { event: "clinic_event" }, () => {
            triggerRefresh();
          })
          .subscribe((status) => {
            if (cancelled || authRequired) return;
            if (status === "SUBSCRIBED") {
              broadcastSubscribed = true;
              pollingActive = false;
              if (fallbackTimer) {
                clearTimeout(fallbackTimer);
                fallbackTimer = null;
              }
              if (pollTimer) {
                clearTimeout(pollTimer);
                pollTimer = null;
              }
              setMode("broadcast");
            } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
              broadcastSubscribed = false;
              startPollingFallback();
            }
          });
        broadcastChannel = ch;
        fallbackTimer = setTimeout(() => {
          if (!cancelled && !authRequired && !broadcastSubscribed) {
            startPollingFallback();
          }
        }, 3000);
      } catch {
        startPollingFallback();
      }
    } else {
      startPollingFallback();
    }

    return () => {
      cancelled = true;
      pollingActive = false;
      broadcastSubscribed = false;
      activeAbort?.abort();
      activeAbort = null;
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
      clearAllTimers();
      cleanupChannel();
    };
  }, [workspaceId, enabled, debounceMs, basePollMs, maxPollMs]);

  return { mode: enabled ? mode : "idle", lastEventAt };
}
