import { getSupabaseServerClient, getSupabaseAdminClient } from "@/lib/supabase-server";
import { resolvePrincipal } from "@/lib/server/auth/context";
import { errorResponse, HttpError } from "@/lib/server/http";
import { subscribeQueueWorkspace, type QueueBroadcastEvent } from "@/lib/server/realtime/queue-broadcast";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const client = await getSupabaseServerClient();
    const principal = await resolvePrincipal(client);
    const admin = getSupabaseAdminClient();

    const workspaceIds = new Set<string>();
    for (const m of principal.memberships ?? []) {
      if (m.status === "active") workspaceIds.add(m.workspace_id);
    }

    if (principal.role === "patient") {
      if (principal.demoSession) {
        workspaceIds.add(principal.demoSession.workspaceId);
      } else {
        const { data: patient } = await admin
          .from("patients")
          .select("id")
          .eq("user_id", principal.id)
          .maybeSingle();
        if (patient) {
          const { data: rels } = await admin
            .from("care_relationships")
            .select("workspace_id")
            .eq("patient_id", patient.id)
            .is("revoked_at", null);
          for (const r of rels ?? []) {
            if (r.workspace_id) workspaceIds.add(r.workspace_id);
          }
        }
      }
    }

    if (!workspaceIds.size) {
      throw new HttpError(403, "WORKSPACE_REQUIRED", "No active workspace scope for queue stream.");
    }

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        const send = (event: string, data: unknown) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          } catch {
            cleanup();
          }
        };

        const unsubscribers: Array<() => void> = [];
        const onEvent = (evt: QueueBroadcastEvent) => {
          send("clinic_event", evt);
        };

        for (const wid of workspaceIds) {
          unsubscribers.push(subscribeQueueWorkspace(wid, onEvent));
        }

        const heartbeat = setInterval(() => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(": keepalive\n\n"));
          } catch {
            cleanup();
          }
        }, 20000);

        const cleanup = () => {
          if (closed) return;
          closed = true;
          clearInterval(heartbeat);
          for (const unsub of unsubscribers) unsub();
          try {
            controller.close();
          } catch {
            // already closed
          }
        };

        request.signal.addEventListener("abort", cleanup, { once: true });
        send("connected", { workspaces: [...workspaceIds], at: new Date().toISOString() });
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
