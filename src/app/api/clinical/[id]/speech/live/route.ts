import { upgradeWebSocket } from "@vercel/functions";
import { getSupabaseServerClient, getSupabaseAdminClient } from "@/lib/supabase-server";
import { speechAvailability, speechContext } from "@/lib/server/speech/service";
import { relaySpeech } from "@/lib/server/speech/stream";
import { errorResponse, HttpError, requireSameOrigin } from "@/lib/server/http";
import { MAX_STREAM_SPEECH_MS } from "@/lib/clinical/audio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    requireSameOrigin(request);
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      throw new HttpError(426, "WEBSOCKET_REQUIRED", "A WebSocket upgrade request is required for live capture.");
    }
    const client = await getSupabaseServerClient();
    const cid = (await params).id;
    const admin = getSupabaseAdminClient();
    const actor = await speechContext(client, cid);

    if (new URL(request.url).searchParams.get("probe") === "1") {
      return upgradeWebSocket(
        (socket) => {
          const timer = setTimeout(() => socket.close(1000, "Probe expired"), 5000);
          socket.once("close", () => clearTimeout(timer));
          socket.on("error", () => clearTimeout(timer));
          socket.once("message", (data, isBinary) => {
            if (isBinary || data.toString() !== JSON.stringify({ type: "transport_probe", payload: "x".repeat(96) })) {
              socket.close(1008, "Invalid probe");
              return;
            }
            socket.send(JSON.stringify({ type: "transport_received", providerCalls: 0 }));
            socket.close(1000, "Masked-frame probe complete");
          });
          socket.send(JSON.stringify({ type: "transport_ready", providerCalls: 0 }));
        },
        { maxPayload: 512 }
      );
    }

    const availability = await speechAvailability(client, () => admin, cid);
    if (!availability.available || availability.mode !== "live") {
      throw new HttpError(503, "LIVE_SPEECH_UNAVAILABLE", availability.reason || "Live speech is unavailable.");
    }

    const q = new URL(request.url).searchParams;
    const key = q.get("operation") ?? "";
    const segmentId = q.get("segment") ?? "";
    const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
    const sequence = Number(q.get("sequence"));
    const revision = Number(q.get("revision"));
    if (
      !uuid.test(key) ||
      !uuid.test(segmentId) ||
      !q.has("sequence") ||
      !q.has("revision") ||
      !Number.isSafeInteger(sequence) ||
      sequence < 0 ||
      sequence > 999 ||
      !Number.isSafeInteger(revision) ||
      revision < 0
    ) {
      throw new HttpError(400, "INVALID_COMMAND", "Saved transcript position is required.");
    }

    const capMs = Math.min(availability.maxClipMs ?? MAX_STREAM_SPEECH_MS, 300_000);
    if (capMs > 60_000 && q.get("streamVersion") !== "2") {
      throw new HttpError(409, "STREAM_PROTOCOL_UPGRADE_REQUIRED", "Extended streaming requires streamVersion=2.");
    }
    return upgradeWebSocket(
      (socket) =>
        relaySpeech(socket, client, admin, {
          cid,
          key,
          segmentId,
          sequence,
          revision,
          capMs: Math.floor(capMs),
          ref: process.env.LIVE_SPEECH_AUTHORIZATION_REF || "deepgram-default",
          actorId: actor.actorId,
        }),
      { maxPayload: 32768 }
    );
  } catch (e) {
    return errorResponse(e);
  }
}
