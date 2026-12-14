import { randomUUID } from "node:crypto";
import { MEDICAL_KEYWORDS } from "@/lib/clinical/medical-hints";
import { errorResponse, HttpError, privateJson, requireSameOrigin } from "@/lib/server/http";
import { requireAuthContext, requireRole, resolveAuthorizedConsultation, UUID_REGEX } from "@/lib/server/scope";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_CHUNK_BYTES = 4 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["doctor"]);

    const key = process.env.DEEPGRAM_API_KEY;
    if (!key) {
      throw new HttpError(503, "SPEECH_UNCONFIGURED", "DEEPGRAM_API_KEY is not configured.");
    }

    const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
    let audioBytes: Uint8Array;
    let audioMime = "audio/wav";
    let consultationId: string | null = request.headers.get("x-consultation-id");
    let sequence = Number(request.headers.get("x-sequence") ?? "0");
    let speaker: "clinician" | "patient" | "unknown" = "unknown";

    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("audio");
      if (!(file instanceof Blob) || file.size === 0) {
        throw new HttpError(400, "AUDIO_REQUIRED", "Upload a non-empty audio file in field 'audio'.");
      }
      if (file.size > MAX_CHUNK_BYTES) {
        throw new HttpError(413, "AUDIO_TOO_LARGE", "Audio chunk exceeds 4 MiB.");
      }
      audioBytes = new Uint8Array(await file.arrayBuffer());
      audioMime = file.type || "audio/webm";
      const cid = form.get("consultationId");
      if (typeof cid === "string" && cid.trim()) consultationId = cid.trim();
      const seq = form.get("sequence");
      if (typeof seq === "string" && /^\d+$/.test(seq)) sequence = Number(seq);
      const spk = form.get("speaker");
      if (spk === "clinician" || spk === "patient") speaker = spk;
    } else if (contentType.startsWith("audio/")) {
      const buf = new Uint8Array(await request.arrayBuffer());
      if (!buf.length) throw new HttpError(400, "AUDIO_REQUIRED", "Non-empty audio body is required.");
      if (buf.byteLength > MAX_CHUNK_BYTES) throw new HttpError(413, "AUDIO_TOO_LARGE", "Audio chunk exceeds 4 MiB.");
      audioBytes = buf;
      audioMime = contentType.split(";")[0];
    } else {
      // Never return raw DEEPGRAM_API_KEY to browser clients
      throw new HttpError(
        400,
        "AUDIO_REQUIRED",
        "Send multipart/form-data or audio/* bytes to transcribe server-side. Use /api/stt/token for direct streaming."
      );
    }

    if (consultationId && UUID_REGEX.test(consultationId)) {
      await resolveAuthorizedConsultation(admin, principal, consultationId, "doctor_write");
    } else {
      consultationId = null;
    }

    const model = process.env.AI_SPEECH_MODEL || "nova-3-medical";
    const language = process.env.AI_SPEECH_LANGUAGE || "multi";
    const url = new URL("https://api.deepgram.com/v1/listen");
    url.searchParams.set("model", model);
    url.searchParams.set("language", language);
    url.searchParams.set("smart_format", "true");
    url.searchParams.set("punctuate", "true");
    for (const hint of MEDICAL_KEYWORDS.slice(0, 100)) {
      url.searchParams.append(model === "nova-2" ? "keywords" : "keyterm", model === "nova-2" ? `${hint}:5` : hint);
    }

    const dgRes = await fetch(url.toString(), {
      method: "POST",
      headers: {
        Authorization: `Token ${key}`,
        "Content-Type": audioMime,
      },
      body: new Uint8Array(audioBytes).buffer,
      signal: AbortSignal.timeout(40000),
      redirect: "error",
    });

    if (!dgRes.ok) {
      throw new HttpError(dgRes.status === 429 ? 429 : 502, "SPEECH_PROVIDER_ERROR", "Deepgram transcription failed.");
    }

    const payload = (await dgRes.json()) as {
      results?: { channels?: Array<{ alternatives?: Array<{ transcript?: string; confidence?: number }> }> };
      metadata?: { request_id?: string };
    };
    const alt = payload.results?.channels?.[0]?.alternatives?.[0];
    const transcript = (alt?.transcript ?? "").trim();

    let savedSegment: Record<string, unknown> | null = null;
    if (transcript && consultationId) {
      const { data: maxRow } = await admin
        .from("clinical_segments")
        .select("sequence")
        .eq("consultation_id", consultationId)
        .order("sequence", { ascending: false })
        .limit(1)
        .maybeSingle();
      const nextSeq = Math.max(Number.isSafeInteger(sequence) ? sequence : 0, (maxRow?.sequence ?? -1) + 1);
      if (nextSeq <= 999) {
        const { data: seg } = await admin
          .from("clinical_segments")
          .insert({
            id: randomUUID(),
            consultation_id: consultationId,
            sequence: nextSeq,
            text: transcript.slice(0, 8000),
            speaker,
            language: language === "hi" ? "hi" : "Hinglish",
            source_type: "speech",
            created_by: principal.id,
          })
          .select("*")
          .single();
        savedSegment = seg;
      }
    }

    return privateJson({
      transcript,
      confidence: alt?.confidence ?? null,
      providerRequestId: payload.metadata?.request_id ?? null,
      segment: savedSegment,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
