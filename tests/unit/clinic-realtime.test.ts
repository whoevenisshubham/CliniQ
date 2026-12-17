// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost:3000/"}
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  useClinicRealtime,
  type ClinicRealtimeMode,
  type ClinicRefreshContext,
  type ClinicRefreshResult,
} from "@/hooks/useClinicRealtime";

type SubscribeHandler = (status: string) => void;
type BroadcastHandler = () => void;

const subscribeHandlers: SubscribeHandler[] = [];
const broadcastHandlers: BroadcastHandler[] = [];
const removeChannelSpy = vi.fn(async () => "ok");

vi.mock("@/lib/supabase", () => ({
  getSupabaseBrowserClient: () => ({
    channel: () => ({
      on: (_type: string, _filter: unknown, cb: BroadcastHandler) => {
        broadcastHandlers.push(cb);
        return {
          subscribe: (cbStatus: SubscribeHandler) => {
            subscribeHandlers.push(cbStatus);
            return { topic: "clinic-queue:test" };
          },
        };
      },
    }),
    removeChannel: removeChannelSpy,
  }),
}));

function Harness({
  workspaceId,
  enabled = true,
  onRefresh,
  onState,
}: {
  workspaceId?: string | null;
  enabled?: boolean;
  onRefresh: (ctx?: ClinicRefreshContext) => void | ClinicRefreshResult | Promise<void | ClinicRefreshResult>;
  onState: (s: { mode: ClinicRealtimeMode; lastEventAt: string | null }) => void;
}) {
  const state = useClinicRealtime({
    workspaceId,
    enabled,
    debounceMs: 50,
    basePollMs: 1_000,
    maxPollMs: 4_000,
    onRefresh,
  });
  onState(state);
  return createElement("div", { "data-mode": state.mode });
}

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon-key");
  subscribeHandlers.length = 0;
  broadcastHandlers.length = 0;
  removeChannelSpy.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useClinicRealtime resilient polling & lifecycle", () => {
  it("recovers from rejected refreshes, applies backoff, and resets interval on subsequent success", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5); // neutral jitter (1.0x)
    let calls = 0;
    const modes: ClinicRealtimeMode[] = [];
    const onRefresh = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new Error("Network flake");
      if (calls === 2) return { ok: false, status: 500 };
      return { ok: true, status: 200 };
    });

    await act(async () => {
      root.render(
        createElement(Harness, {
          workspaceId: "ws-1",
          onRefresh,
          onState: (s) => modes.push(s.mode),
        })
      );
    });

    // Wait past 3000ms subscribe fallback into polling mode
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(modes.at(-1)).toBe("polling");

    // 1st poll at 1000ms throws -> survives and backs off to 1500ms
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(calls).toBe(1);
    expect(modes.at(-1)).toBe("polling");

    // Not yet fired at +1200ms (< 1500ms backoff), fires at +1500ms
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_200);
    });
    expect(calls).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(calls).toBe(2);

    // 2nd poll returned 500 -> backs off to 2250ms
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(calls).toBe(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(calls).toBe(3);

    // 3rd poll succeeded -> backoff resets to base 1000ms!
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(calls).toBe(4);
  });

  it("never overlaps in-flight poll refreshes", async () => {
    let resolveFirst!: (val: ClinicRefreshResult) => void;
    let calls = 0;
    const onRefresh = vi.fn(() => {
      calls += 1;
      if (calls === 1) {
        return new Promise<ClinicRefreshResult>((r) => {
          resolveFirst = r;
        });
      }
      return Promise.resolve({ ok: true, status: 200 });
    });

    await act(async () => {
      root.render(
        createElement(Harness, {
          workspaceId: null, // immediate polling
          onRefresh,
          onState: () => {},
        })
      );
    });

    // First poll fires and hangs
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_200);
    });
    expect(calls).toBe(1);

    // Even after a long delay while poll #1 is in-flight, poll #2 must NOT start
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(calls).toBe(1);

    // Resolve poll #1 -> next poll starts normally
    await act(async () => {
      resolveFirst({ ok: true, status: 200 });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_250);
    });
    expect(calls).toBe(2);
  });

  it("stops polling immediately on 401/403 authentication errors and switches to auth_required", async () => {
    let calls = 0;
    let latestMode: ClinicRealtimeMode = "idle";
    const onRefresh = vi.fn(async () => {
      calls += 1;
      return { ok: false, status: 401 };
    });

    await act(async () => {
      root.render(
        createElement(Harness, {
          workspaceId: "ws-auth",
          onRefresh,
          onState: (s) => {
            latestMode = s.mode;
          },
        })
      );
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_300);
    });
    expect(calls).toBe(1);
    expect(latestMode).toBe("auth_required");
    expect(removeChannelSpy).toHaveBeenCalledTimes(1);

    // Advancing 60 seconds must produce zero additional polls
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(calls).toBe(1);
  });

  it("pauses polling when tab is hidden and resumes when visible", async () => {
    let calls = 0;
    const visibilitySpy = vi.spyOn(document, "visibilityState", "get");
    visibilitySpy.mockReturnValue("visible");

    await act(async () => {
      root.render(
        createElement(Harness, {
          workspaceId: null,
          onRefresh: async () => {
            calls += 1;
            return { ok: true, status: 200 };
          },
          onState: () => {},
        })
      );
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_250);
    });
    expect(calls).toBe(1);

    // Hide tab
    await act(async () => {
      visibilitySpy.mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(calls).toBe(1);

    // Show tab
    await act(async () => {
      visibilitySpy.mockReturnValue("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(1_250);
    });
    expect(calls).toBe(2);
  });

  it("cancels polling when Broadcast reaches SUBSCRIBED and restarts polling on CLOSED", async () => {
    let calls = 0;
    let latestMode: ClinicRealtimeMode = "idle";

    await act(async () => {
      root.render(
        createElement(Harness, {
          workspaceId: "ws-live",
          onRefresh: async () => {
            calls += 1;
            return { ok: true, status: 200 };
          },
          onState: (s) => {
            latestMode = s.mode;
          },
        })
      );
    });

    // Subscribe succeeds before 3000ms fallback
    await act(async () => {
      subscribeHandlers[0]?.("SUBSCRIBED");
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(latestMode).toBe("broadcast");
    expect(calls).toBe(0);

    // Broadcast event triggers debounced refresh
    await act(async () => {
      broadcastHandlers[0]?.();
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(calls).toBe(1);

    // Channel closes -> polling fallback kicks in cleanly
    await act(async () => {
      subscribeHandlers[0]?.("CLOSED");
      await vi.advanceTimersByTimeAsync(1_250);
    });
    expect(latestMode).toBe("polling");
    expect(calls).toBe(2);
  });

  it("aborts stale workspace in-flight signal when workspaceId changes", async () => {
    const capturedSignals: AbortSignal[] = [];
    const onRefresh = vi.fn(
      (ctx?: ClinicRefreshContext) =>
        new Promise<ClinicRefreshResult>(() => {
          if (ctx?.signal) capturedSignals.push(ctx.signal);
        })
    );

    await act(async () => {
      root.render(
        createElement(Harness, {
          workspaceId: "ws-a",
          onRefresh,
          onState: () => {},
        })
      );
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_300);
    });
    expect(capturedSignals.length).toBe(1);
    expect(capturedSignals[0].aborted).toBe(false);

    // Change workspace -> old signal aborted immediately
    await act(async () => {
      root.render(
        createElement(Harness, {
          workspaceId: "ws-b",
          onRefresh,
          onState: () => {},
        })
      );
    });
    expect(capturedSignals[0].aborted).toBe(true);
  });

  it.each([401, 403])(
    "transitions to auth_required and removes Broadcast channel on Broadcast-triggered HTTP %s",
    async (status) => {
      let calls = 0;
      let latestMode: ClinicRealtimeMode = "idle";
      const onRefresh = vi.fn(async () => {
        calls += 1;
        return { ok: false, status };
      });

      await act(async () => {
        root.render(
          createElement(Harness, {
            workspaceId: "ws-bc-auth",
            onRefresh,
            onState: (s) => {
              latestMode = s.mode;
            },
          })
        );
      });

      await act(async () => {
        subscribeHandlers[0]?.("SUBSCRIBED");
      });
      expect(latestMode).toBe("broadcast");

      await act(async () => {
        broadcastHandlers[0]?.();
        await vi.advanceTimersByTimeAsync(100);
      });

      expect(calls).toBe(1);
      expect(latestMode).toBe("auth_required");
      expect(removeChannelSpy).toHaveBeenCalledTimes(1);

      // Even if stray broadcast events or poll timers advance, zero refreshes occur after auth_required
      await act(async () => {
        broadcastHandlers[0]?.();
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(calls).toBe(1);
    }
  );

  it("stops polling and clears channels on Poll-triggered HTTP 403", async () => {
    let calls = 0;
    let latestMode: ClinicRealtimeMode = "idle";
    const onRefresh = vi.fn(async () => {
      calls += 1;
      throw Object.assign(new Error("Forbidden"), { status: 403 });
    });

    await act(async () => {
      root.render(
        createElement(Harness, {
          workspaceId: "ws-poll-403",
          onRefresh,
          onState: (s) => {
            latestMode = s.mode;
          },
        })
      );
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_300);
    });
    expect(calls).toBe(1);
    expect(latestMode).toBe("auth_required");
    expect(removeChannelSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(calls).toBe(1);
  });

  it("preserves Broadcast subscription when Broadcast refresh throws network error or transient 503 and recovers on next success", async () => {
    let calls = 0;
    let latestMode: ClinicRealtimeMode = "idle";
    let latestEventAt: string | null = null;
    const onRefresh = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new Error("Network down");
      if (calls === 2) return { ok: false, status: 503 };
      return { ok: true, status: 200 };
    });

    await act(async () => {
      root.render(
        createElement(Harness, {
          workspaceId: "ws-bc-recover",
          onRefresh,
          onState: (s) => {
            latestMode = s.mode;
            latestEventAt = s.lastEventAt;
          },
        })
      );
    });

    await act(async () => {
      subscribeHandlers[0]?.("SUBSCRIBED");
    });
    expect(latestMode).toBe("broadcast");

    await act(async () => {
      broadcastHandlers[0]?.();
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(calls).toBe(1);
    expect(latestMode).toBe("broadcast");
    expect(latestEventAt).toBeNull();
    expect(removeChannelSpy).not.toHaveBeenCalled();

    await act(async () => {
      broadcastHandlers[0]?.();
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(calls).toBe(2);
    expect(latestMode).toBe("broadcast");
    expect(latestEventAt).toBeNull();

    await act(async () => {
      broadcastHandlers[0]?.();
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(calls).toBe(3);
    expect(latestMode).toBe("broadcast");
    expect(latestEventAt).toBeTruthy();
  });

  it("resets mode to idle immediately when disabled and halts refreshes", async () => {
    let calls = 0;
    let latestMode: ClinicRealtimeMode = "idle";
    const onRefresh = vi.fn(async () => {
      calls += 1;
      return { ok: true, status: 200 };
    });

    await act(async () => {
      root.render(
        createElement(Harness, {
          workspaceId: "ws-disable",
          enabled: true,
          onRefresh,
          onState: (s) => {
            latestMode = s.mode;
          },
        })
      );
    });

    await act(async () => {
      subscribeHandlers[0]?.("SUBSCRIBED");
    });
    expect(latestMode).toBe("broadcast");

    await act(async () => {
      root.render(
        createElement(Harness, {
          workspaceId: "ws-disable",
          enabled: false,
          onRefresh,
          onState: (s) => {
            latestMode = s.mode;
          },
        })
      );
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(latestMode).toBe("idle");
    expect(calls).toBe(0);
    expect(removeChannelSpy).toHaveBeenCalledTimes(1);
  });

  it("aborts an in-flight Broadcast-triggered refresh when workspaceId changes and ignores stale response", async () => {
    const signals: AbortSignal[] = [];
    let resolveStale!: (v: ClinicRefreshResult) => void;
    let latestEventAt: string | null = null;
    const onRefresh = vi.fn((ctx?: ClinicRefreshContext) => {
      if (ctx?.signal) signals.push(ctx.signal);
      if (signals.length === 1) {
        return new Promise<ClinicRefreshResult>((r) => {
          resolveStale = r;
        });
      }
      return Promise.resolve({ ok: true, status: 200 });
    });

    await act(async () => {
      root.render(
        createElement(Harness, {
          workspaceId: "ws-1",
          onRefresh,
          onState: (s) => {
            latestEventAt = s.lastEventAt;
          },
        })
      );
    });

    await act(async () => {
      subscribeHandlers[0]?.("SUBSCRIBED");
      broadcastHandlers[0]?.();
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(false);

    // Switch workspace while Broadcast refresh is still pending
    await act(async () => {
      root.render(
        createElement(Harness, {
          workspaceId: "ws-2",
          onRefresh,
          onState: (s) => {
            latestEventAt = s.lastEventAt;
          },
        })
      );
    });
    expect(signals[0].aborted).toBe(true);

    // Late resolution of stale workspace-1 refresh must NOT touch lastEventAt
    await act(async () => {
      resolveStale({ ok: true, status: 200 });
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(latestEventAt).toBeNull();
  });
});
