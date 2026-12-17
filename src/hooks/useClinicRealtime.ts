"use client";

import { useEffect, useRef, useState } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase";

export type ClinicRealtimeMode = "idle" | "broadcast" | "polling";

interface UseClinicRealtimeOptions {
  workspaceId?: string | null;
  enabled?: boolean;
  debounceMs?: number;
  onRefresh: () => void | Promise<void>;
}

const POLL_BASE_MS = 6_000;
const POLL_MAX_MS = 30_000;

function withJitter(ms: number): number {
  const factor = 0.85 + Math.random() * 0.3;
  return Math.round(ms * factor);
}

/**
 * Subscribes to non-PHI clinic queue notifications via:
 * 1. Private Supabase Realtime Broadcast (`clinic-queue:{workspaceId}`, `config: { private: true }`)
 * 2. Bounded, visibility-aware authenticated polling fallback (replaces process-local SSE for serverless compatibility).
 */
export function useClinicRealtime({
  workspaceId,
  enabled = true,
  debounceMs = 250,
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
    if (!enabled) {
      return;
    }

    let cancelled = false;
    let broadcastSubscribed = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let pollDelayMs = POLL_BASE_MS;
    let pollInFlight = false;
    let pollingActive = false;
    let broadcastChannel: ReturnType<ReturnType<typeof getSupabaseBrowserClient>["channel"]> | null = null;

    const triggerRefresh = () => {
      if (cancelled) return;
      setLastEventAt(new Date().toISOString());
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        if (!cancelled) void onRefreshRef.current();
      }, debounceMs);
    };

    const scheduleNextPoll = () => {
      if (cancelled || !pollingActive) return;
      if (pollTimer) clearTimeout(pollTimer);
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      pollTimer = setTimeout(async () => {
        if (cancelled || !pollingActive) return;
        if (!pollInFlight) {
          pollInFlight = true;
          try {
            await onRefreshRef.current();
            if (!cancelled) setLastEventAt(new Date().toISOString());
          } finally {
            pollInFlight = false;
          }
        }
        pollDelayMs = Math.min(POLL_MAX_MS, Math.round(pollDelayMs * 1.5));
        scheduleNextPoll();
      }, withJitter(pollDelayMs));
    };

    const startPollingFallback = () => {
      if (cancelled || pollingActive) return;
      pollingActive = true;
      pollDelayMs = POLL_BASE_MS;
      setMode("polling");
      scheduleNextPoll();
    };

    const onVisibilityChange = () => {
      if (cancelled || !pollingActive) return;
      if (document.visibilityState === "visible") {
        pollDelayMs = POLL_BASE_MS;
        scheduleNextPoll();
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
            if (cancelled) return;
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
          if (!cancelled && !broadcastSubscribed) {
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
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
      if (timerRef.current) clearTimeout(timerRef.current);
      if (fallbackTimer) clearTimeout(fallbackTimer);
      if (pollTimer) clearTimeout(pollTimer);
      if (broadcastChannel) {
        try {
          const sb = getSupabaseBrowserClient();
          void sb.removeChannel(broadcastChannel);
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, [workspaceId, enabled, debounceMs]);

  return { mode, lastEventAt };
}
