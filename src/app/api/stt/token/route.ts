import { errorResponse, privateJson, requireSameOrigin } from "@/lib/server/http";
import { requireAuthContext, requireRole } from "@/lib/server/scope";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { principal } = await requireAuthContext();
    requireRole(principal, ["doctor"]);

    const apiKey = process.env.DEEPGRAM_API_KEY?.trim();
    if (!apiKey) {
      return privateJson({
        mode: "unconfigured",
        reason: "DEEPGRAM_API_KEY is not configured.",
      });
    }

    const projectId = process.env.DEEPGRAM_PROJECT_ID?.trim();
    if (!projectId) {
      return privateJson({
        mode: "chunked",
        endpoint: "/api/transcribe",
        chunkIntervalMs: 2500,
      });
    }

    try {
      const res = await fetch(
        `https://api.deepgram.com/v1/projects/${encodeURIComponent(projectId)}/keys`,
        {
          method: "POST",
          headers: {
            Authorization: `Token ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            comment: `cliniq-ephemeral-${principal.id.slice(0, 8)}`,
            scopes: ["usage:write"],
            time_to_live_in_seconds: 60,
          }),
          signal: AbortSignal.timeout(4500),
        }
      );

      if (!res.ok) {
        return privateJson({
          mode: "chunked",
          endpoint: "/api/transcribe",
          chunkIntervalMs: 2500,
          fallbackReason: `Deepgram scoped key mint returned HTTP ${res.status}`,
        });
      }

      const keyPayload = (await res.json()) as { key?: string; api_key_id?: string };
      if (!keyPayload.key) {
        return privateJson({
          mode: "chunked",
          endpoint: "/api/transcribe",
          chunkIntervalMs: 2500,
        });
      }

      return privateJson({
        mode: "direct_ws",
        token: keyPayload.key,
        expiresInSeconds: 60,
        wsUrl:
          "wss://api.deepgram.com/v1/listen?model=nova-3&language=multi&smart_format=true&interim_results=true&diarize=true&endpointing=350",
      });
    } catch {
      return privateJson({
        mode: "chunked",
        endpoint: "/api/transcribe",
        chunkIntervalMs: 2500,
      });
    }
  } catch (error) {
    return errorResponse(error);
  }
}
