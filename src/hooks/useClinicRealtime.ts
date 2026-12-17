"use client";

import { useEffect, useRef, useState } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase";

export type ClinicRealtimeMode = "idle" | "broadcast" | "sse";

interface UseClinicRealtimeOptions {
  workspaceId?: string | null;
  enabled?: boolean;
  debounceMs?: number;
  onRefresh: () => void | Promise<void>;
}

/**
 * Subscribes to non-PHI clinic queue notifications via:
 * 1. Server-published Supabase Realtime Broadcast (`clinic-queue:{workspaceId}`, event `clinic_event`)
 * 2. Automatic `/api/queue/stream` SSE fallback when Broadcast is unavailable or env vars are absent.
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
    let sseTimer: ReturnType<typeof setTimeout> | null = null;
    let eventSource: EventSource | null = null;
    let broadcastChannel: ReturnType<ReturnType<typeof getSupabaseBrowserClient>["channel"]> | null =
      null;

    const triggerRefresh = () => {
      if (cancelled) return;
      setLastEventAt(new Date().toISOString());
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        if (!cancelled) void onRefreshRef.current();
      }, debounceMs);
    };

    const startSseFallback = () => {
      if (cancelled || eventSource || typeof EventSource === "undefined") return;
      try {
        const es = new EventSource("/api/queue/stream");
        eventSource = es;
        es.onopen = () => {
          if (!cancelled) setMode("sse");
        };
        es.addEventListener("clinic_event", () => {
          triggerRefresh();
        });
        es.onmessage = () => {
          triggerRefresh();
        };
        es.onerror = () => {
          // EventSource auto-reconnects unless closed; keep quiet
        };
      } catch {
        // Ignore if EventSource unsupported
      }
    };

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
              if (sseTimer) {
                clearTimeout(sseTimer);
                sseTimer = null;
              }
              setMode("broadcast");
            } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
              broadcastSubscribed = false;
              startSseFallback();
            }
          });
        broadcastChannel = ch;
        // Start SSE fallback only if Broadcast does not subscribe within 3s
        sseTimer = setTimeout(() => {
          if (!cancelled && !broadcastSubscribed && !eventSource) {
            startSseFallback();
          }
        }, 3000);
      } catch {
        startSseFallback();
      }
    } else {
      startSseFallback();
    }

    return () => {
      cancelled = true;
      if (timerRef.current) clearTimeout(timerRef.current);
      if (sseTimer) clearTimeout(sseTimer);
      if (eventSource) {
        eventSource.close();
        eventSource = null;
      }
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

  return { mode: enabled ? mode : "idle", lastEventAt };
}
