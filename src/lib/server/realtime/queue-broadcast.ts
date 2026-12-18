import "server-only";
import { EventEmitter } from "node:events";
import { getSupabaseAdminClient } from "@/lib/supabase-server";

export type QueueBroadcastEvent = {
  type: "queue_updated" | "intake_created" | "consultation_started" | "consultation_completed" | "vitals_updated";
  workspaceId: string;
  queueId?: string;
  status?: string;
  priority?: string;
  at: string;
};

export type BroadcastPublishResult =
  | { status: "accepted" }
  | { status: "rejected"; reason: string }
  | { status: "timeout" }
  | { status: "unconfigured" }
  | { status: "network_error" };

declare global {
  var __cliniq_queue_bus__: EventEmitter | undefined;
}

const bus = globalThis.__cliniq_queue_bus__ ?? new EventEmitter();
bus.setMaxListeners(200);
if (!globalThis.__cliniq_queue_bus__) globalThis.__cliniq_queue_bus__ = bus;

export function subscribeQueueWorkspace(workspaceId: string, listener: (event: QueueBroadcastEvent) => void): () => void {
  const channel = `clinic-queue:${workspaceId}`;
  bus.on(channel, listener);
  return () => {
    bus.off(channel, listener);
  };
}

/**
 * Publishes strictly non-PHI clinic queue notifications via Supabase Realtime HTTP Broadcast (`httpSend`),
 * without opening a persistent server-side WebSocket.
 */
export async function broadcastQueueChange(
  workspaceId: string | null | undefined,
  event: Omit<QueueBroadcastEvent, "workspaceId" | "at"> & { at?: string }
): Promise<BroadcastPublishResult> {
  if (!workspaceId) return { status: "unconfigured" };
  const payload: QueueBroadcastEvent = {
    type: event.type,
    workspaceId,
    queueId: event.queueId,
    status: event.status,
    priority: event.priority,
    at: event.at ?? new Date().toISOString(),
  };

  // In-process bus retained strictly for local unit/integration test listeners
  bus.emit(`clinic-queue:${workspaceId}`, payload);

  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { status: "unconfigured" };
  }

  const admin = getSupabaseAdminClient();
  const channel = admin.channel(`clinic-queue:${workspaceId}`, {
    config: { private: true },
  });

  try {
    const result = await channel.httpSend("clinic_event", payload, { timeout: 3000 });
    if (result.success) {
      return { status: "accepted" };
    }
    const errText = "error" in result && result.error ? String(result.error) : "REJECTED";
    if (/timeout|abort/i.test(errText)) {
      console.warn(JSON.stringify({ event: "realtime_broadcast_timeout" }));
      return { status: "timeout" };
    }
    console.warn(JSON.stringify({ event: "realtime_broadcast_rejected" }));
    return { status: "rejected", reason: "BROADCAST_REJECTED" };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/timeout|abort/i.test(msg)) {
      console.warn(JSON.stringify({ event: "realtime_broadcast_timeout" }));
      return { status: "timeout" };
    }
    console.warn(JSON.stringify({ event: "realtime_broadcast_network_error" }));
    return { status: "network_error" };
  } finally {
    try {
      await admin.removeChannel(channel);
    } catch {
      // Ignore cleanup errors on stateless HTTP channel
    }
  }
}
