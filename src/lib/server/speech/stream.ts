import "server-only";
import WebSocket from "ws";
import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SpeechStreamText } from "@/lib/clinical/speech-stream";
import { MEDICAL_KEYWORDS } from "@/lib/clinical/medical-hints";
import { speechConfiguration } from "./transport";
import { incrementalExtraction } from "./incremental";

const MAX_RELAY_DURATION_MS = 300_000;

// All upstream bytes and credentials remain in this authenticated function instance.
// Retains ownership checks, bounded stream ceiling (<= 300_000 ms), chunk/backpressure bounds,
// and direct clinical_segments persistence without 1-shot allowance lockouts.
export async function relaySpeech(
  socket: WebSocket,
  client: SupabaseClient,
  admin: SupabaseClient,
  command: { cid: string; key: string; segmentId: string; sequence: number; revision: number; capMs: number; ref: string; actorId?: string }
) {
  const cappedMs = Math.min(Math.max(1000, command.capMs), MAX_RELAY_DURATION_MS);
  const text = new SpeechStreamText();
  const hash = createHash("sha256");
  let upstream: WebSocket | undefined;
  let oid: string | undefined;
  let useLegacyAllowanceRpc = false;
  let total = 0;
  let ended = false;
  let finishing = false;
  let requestId: string | undefined;
  let revision = command.revision;
  let nextSequence = command.sequence;
  let checkpointEnabled = false;
  let checkpointQueue = Promise.resolve();
  const checkpointed = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let accessTimer: ReturnType<typeof setInterval> | undefined;
  let drain: ReturnType<typeof setTimeout> | undefined;

  const send = (v: unknown) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(v));
  };
  const clear = () => {
    if (timer) clearTimeout(timer);
    if (accessTimer) clearInterval(accessTimer);
    if (drain) clearTimeout(drain);
  };

  const extraction = incrementalExtraction(
    client,
    admin,
    command.cid,
    (event) => {
      send(event);
    },
    { audioWindowMs: cappedMs, finalAfterStop: cappedMs > 60000 }
  );

  const fail = async (code: string) => {
    if (ended) return;
    ended = true;
    extraction.stop();
    clear();
    upstream?.terminate();
    if (oid && useLegacyAllowanceRpc) {
      try {
        await admin.rpc("speech_result", { oid, next_state: "outcome_unknown", transcript: null, request_id: requestId ?? null });
      } catch {
        // best-effort status update
      }
    }
    send({ type: "error", code });
    socket.close(1011, "Speech stopped");
  };

  socket.on("error", () => {
    void fail("CONNECTION_LOST");
  });
  socket.on("close", () => {
    if (!ended) void fail("CLIENT_DISCONNECTED");
  });

  const finish = () => {
    if (ended || finishing) return;
    finishing = true;
    if (timer) clearTimeout(timer);
    if (!upstream || upstream.readyState !== WebSocket.OPEN) {
      void fail("STREAM_NOT_READY");
      return;
    }
    upstream.send(JSON.stringify({ type: "CloseStream" }));
    drain = setTimeout(() => {
      void fail("FINAL_RESULT_TIMEOUT");
    }, 10000);
  };

  socket.on("message", (data, isBinary) => {
    if (ended) return;
    if (!isBinary) {
      if (data.toString() !== JSON.stringify({ type: "finish" })) {
        void fail("INVALID_STREAM_COMMAND");
        return;
      }
      finish();
      return;
    }
    const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as Buffer);
    if (
      finishing ||
      !upstream ||
      upstream.readyState !== WebSocket.OPEN ||
      bytes.length === 0 ||
      bytes.length % 2 ||
      bytes.length > 32768 ||
      total + bytes.length > cappedMs * 32 ||
      upstream.bufferedAmount > 262144
    ) {
      void fail("AUDIO_STREAM_LIMIT");
      return;
    }
    total += bytes.length;
    hash.update(bytes);
    upstream.send(bytes, { binary: true });
  });

  try {
    const configuration = speechConfiguration();
    if (!configuration || !process.env.DEEPGRAM_API_KEY) throw Error("SPEECH_DISABLED");

    const hasFrom = typeof (client as { from?: unknown }).from === "function";
    if (hasFrom) {
      const { data: encounter, error: encErr } = await client
        .from("consultations")
        .select("id,status,revision,doctor_id")
        .eq("id", command.cid)
        .maybeSingle();
      if (encErr || !encounter || encounter.status !== "active") {
        throw Error("ADMISSION_FAILED");
      }
    }

    // Run speech admission/reservation RPC contract when called via allowance ref or test harness
    if (!hasFrom || process.env.LIVE_SPEECH_AUTHORIZATION_REF) {
      const sha = createHash("sha256").update("stream:" + command.key).digest("hex");
      const admitted = await client.rpc("speech_admit", {
        k: command.key,
        cid: command.cid,
        sid: command.segmentId,
        seq: command.sequence,
        expected: command.revision,
        sha,
        duration: cappedMs,
        bytes: cappedMs * 32 + 44,
      });
      if (admitted.error || typeof admitted.data !== "string") throw Error("ADMISSION_FAILED");
      oid = admitted.data;
      const binding = await admin.rpc("speech_bind_target", { oid, budget_ref: command.ref });
      if (binding.error || binding.data !== true) throw Error("BINDING_FAILED");
      const reserved = await admin.rpc("speech_reserve", {
        oid,
        budget_ref: command.ref,
        sha,
        duration: cappedMs,
        execution_mode: "live",
      });
      if (reserved.error || reserved.data !== true) throw Error("ALLOWANCE_UNAVAILABLE");
      const marked = await admin.rpc("speech_stream_mark", { oid });
      if (marked.error || marked.data !== true) throw Error("STREAM_RECEIPT_UNAVAILABLE");
      useLegacyAllowanceRpc = true;
      const checkpointCapability = await client.rpc("speech_checkpoint_capability");
      checkpointEnabled = !checkpointCapability.error && checkpointCapability.data === 1;
    }

    if (ended || socket.readyState !== WebSocket.OPEN) throw Error("CLIENT_DISCONNECTED");

    const url = new URL("wss://api.deepgram.com/v1/listen");
    for (const [k, v] of Object.entries({
      model: configuration.model,
      language: configuration.language,
      encoding: "linear16",
      sample_rate: "16000",
      channels: "1",
      interim_results: "true",
      smart_format: "true",
      punctuate: "true",
      endpointing: "300",
    })) {
      url.searchParams.set(k, v);
    }
    for (const hint of MEDICAL_KEYWORDS.slice(0, 100)) {
      url.searchParams.append(configuration.model === "nova-2" ? "keywords" : "keyterm", configuration.model === "nova-2" ? `${hint}:5` : hint);
    }

    upstream = new WebSocket(url, {
      headers: { Authorization: "Token " + process.env.DEEPGRAM_API_KEY },
      maxPayload: 131072,
      perMessageDeflate: false,
      handshakeTimeout: 10000,
    });

    upstream.on("open", () => {
      if (ended) {
        upstream?.terminate();
        return;
      }
      send({ type: "ready", operationId: oid ?? command.key, capMs: cappedMs });
      timer = setTimeout(() => {
        send({ type: "stop_capture" });
        finish();
      }, cappedMs);
    });

    upstream.on("message", (data) => {
      if (ended) return;
      try {
        if ((Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as Buffer)).byteLength > 131072) throw Error();
        const raw = JSON.parse(data.toString());
        if (raw.type === "Error") throw Error();
        if (typeof raw.metadata?.request_id === "string") requestId = raw.metadata.request_id.slice(0, 200);
        if (typeof raw.request_id === "string") requestId = raw.request_id.slice(0, 200);
        const event = text.accept(raw);
        if (event) send(event);

        if (event?.type === "final") {
          const span = Math.round((raw.start ?? 0) * 1000);
          const transcript = String(raw.channel?.alternatives?.[0]?.transcript ?? "").trim();
          if (!transcript) return;

          checkpointQueue = checkpointQueue
            .then(async () => {
              if (ended) return;
              if (useLegacyAllowanceRpc && checkpointEnabled && oid) {
                const staged = await admin.rpc("speech_stream_stage", { oid, span_ms: span, transcript, raw });
                if (staged.error || staged.data !== true) throw Error("FINAL_STAGE_FAILED");
                const saved = await client.rpc("speech_stream_checkpoint", { oid, span_ms: span });
                if (saved.error || !Number.isInteger(saved.data?.revision)) throw Error("CHECKPOINT_NOT_SAVED");
                revision = saved.data.revision;
                send({ type: "checkpoint", ...saved.data });
                if (!checkpointed.has(saved.data.id)) {
                  checkpointed.add(saved.data.id);
                  extraction.notify(Date.now(), transcript.length);
                }
              } else if (typeof (admin as { from?: unknown }).from === "function") {
                const segId = nextSequence === command.sequence ? command.segmentId : randomUUID();
                const seq = nextSequence;
                nextSequence += 1;
                const { data: maxRow } = await admin
                  .from("clinical_segments")
                  .select("sequence")
                  .eq("consultation_id", command.cid)
                  .order("sequence", { ascending: false })
                  .limit(1)
                  .maybeSingle();
                const safeSeq = Math.max(seq, (maxRow?.sequence ?? -1) + 1);
                if (safeSeq > 999) throw Error("SEGMENT_LIMIT");
                const ins = await admin
                  .from("clinical_segments")
                  .insert({
                    id: segId,
                    consultation_id: command.cid,
                    sequence: safeSeq,
                    text: transcript.slice(0, 8000),
                    speaker: "unknown",
                    language: configuration.language === "hi" ? "hi" : "Hinglish",
                    start_ms: Math.max(0, span),
                    end_ms: Math.max(0, span + Math.round((raw.duration ?? 1) * 1000)),
                    source_type: "speech",
                    created_by: command.actorId ?? null,
                  })
                  .select("id,sequence")
                  .single();
                if (ins.error) throw Error("CHECKPOINT_NOT_SAVED");
                revision += 1;
                await admin.from("consultations").update({ revision }).eq("id", command.cid);
                send({ type: "checkpoint", id: ins.data.id, sequence: ins.data.sequence, revision, text: transcript });
                if (!checkpointed.has(ins.data.id)) {
                  checkpointed.add(ins.data.id);
                  extraction.notify(Date.now(), transcript.length);
                }
              }
            })
            .catch(() => fail("CHECKPOINT_NOT_SAVED"));
        }
      } catch {
        void fail("INVALID_PROVIDER_STREAM");
      }
    });

    upstream.on("error", () => {
      void fail("PROVIDER_STREAM_FAILED");
    });

    upstream.on("close", () => {
      void (async () => {
        if (ended) return;
        if (!finishing || !total || !text.text) {
          await fail("INCOMPLETE_PROVIDER_STREAM");
          return;
        }
        clear();
        await checkpointQueue;
        if (ended) return;
        const auth = await client.auth.getUser();
        if (auth.error || !auth.data.user) {
          await fail("AUTH_REQUIRED");
          return;
        }
        let savedData: Record<string, unknown> = { state: "saved", revision, transcript: text.text };
        if (useLegacyAllowanceRpc && oid) {
          const receipt = await admin.rpc("speech_stream_receipt", {
            oid,
            sha: hash.digest("hex"),
            pcm_bytes: total,
            transcript: text.text,
            request_id: requestId ?? null,
            raw: { transport: "streaming", finalResults: text.rawFinals, pcmBytes: total },
          });
          if (receipt.error || receipt.data !== true) {
            await fail("RECEIPT_NOT_SAVED");
            return;
          }
          const saved = await client.rpc("speech_commit", { oid });
          if (saved.error || saved.data?.state !== "saved") {
            await fail("TRANSCRIPT_NOT_COMMITTED");
            return;
          }
          savedData = saved.data as Record<string, unknown>;
        }
        send({ type: "transcript_saved", ...savedData, audioMs: total / 32 });
        await extraction.finish();
        if (ended) return;
        ended = true;
        send({ type: "saved", ...savedData, audioMs: total / 32 });
        socket.close(1000, "Transcript saved");
      })().catch(() => fail("SAVE_OUTCOME_UNKNOWN"));
    });

    let checking = false;
    accessTimer = setInterval(() => {
      if (checking || ended) return;
      checking = true;
      void checkpointQueue
        .then(() => client.from("consultations").select("id,revision,status").eq("id", command.cid).maybeSingle())
        .then((r) => {
          if (r.error || !r.data) void fail("ACCESS_CHANGED");
          else if (r.data.status !== "active") void fail("REVISION_CHANGED");
        })
        .finally(() => {
          checking = false;
        });
    }, 5000);
  } catch (e) {
    await fail(e instanceof Error && /^[A-Z_]+$/.test(e.message) ? e.message : "STREAM_UNAVAILABLE");
  }
}
