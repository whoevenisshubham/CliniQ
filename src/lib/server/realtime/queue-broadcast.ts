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
 * Publishes strictly non-PHI clinic queue notifications via in-process SSE bus
 * and Supabase Realtime Broadcast. Never emits patient names, notes, or clinical data.
 */
export async function broadcastQueueChange(
  workspaceId: string | null | undefined,
  event: Omit<QueueBroadcastEvent, "workspaceId" | "at"> & { at?: string }
) {
  if (!workspaceId) return;
  const payload: QueueBroadcastEvent = {
    type: event.type,
    workspaceId,
    queueId: event.queueId,
    status: event.status,
    priority: event.priority,
    at: event.at ?? new Date().toISOString(),
  };

  bus.emit(`clinic-queue:${workspaceId}`, payload);

  try {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
    const admin = getSupabaseAdminClient();
    const channel = admin.channel(`clinic-queue:${workspaceId}`, {
      config: { private: true },
    });
    await channel.send({
      type: "broadcast",
      event: "clinic_event",
      payload,
    });
    await admin.removeChannel(channel);
  } catch {
    // Best-effort realtime broadcast; database transaction already succeeded
  }
}
