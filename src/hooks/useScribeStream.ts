"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ScribeState, TranscriptSegment } from "@/lib/types";

export type ScribeTransportMode = "idle" | "relay_ws" | "direct_ws" | "chunked";

interface UseScribeStreamOptions {
  consultationId: string;
  initialSegments?: TranscriptSegment[];
  onExtractReady?: (segments: TranscriptSegment[], fullTranscript: string) => Promise<void> | void;
  extractDebounceMs?: number;
}

function detectLanguageTag(text: string): "en" | "hi" | "Hinglish" | "unknown" {
  const hasDevanagari = /[\u0900-\u097F]/.test(text);
  const hasHinglishTokens = /\b(hai|nahi|bukhar|dard|dawai|goli|subah|shaam|khana|pehle|baad|hafta|din)\b/i.test(
    text
  );
  if (hasDevanagari) return "hi";
  if (hasHinglishTokens) return "Hinglish";
  return text.trim().length > 0 ? "en" : "unknown";
}

function normalizeSpeaker(raw?: number | string): "doctor" | "patient" | "unknown" {
  if (raw === 0 || raw === "clinician" || raw === "doctor") return "doctor";
  if (raw === 1 || raw === "patient") return "patient";
  return "unknown";
}

export function useScribeStream(options: UseScribeStreamOptions) {
  const {
    consultationId,
    initialSegments = [],
    onExtractReady,
    extractDebounceMs = 1200,
  } = options;

  const [state, setState] = useState<ScribeState>({
    segments: initialSegments,
    interim_text: "",
    full_transcript: initialSegments.map((s) => s.text).join(" "),
    is_recording: false,
    duration_ms: 0,
    word_count: initialSegments
      .map((s) => s.text)
      .join(" ")
      .trim()
      .split(/\s+/)
      .filter(Boolean).length,
    detected_language: "en",
    error: null,
  });
  const [isConnecting, setIsConnecting] = useState(false);
  const [mode, setMode] = useState<ScribeTransportMode>("idle");

  const segmentsRef = useRef<TranscriptSegment[]>(initialSegments);
  const seqRef = useRef<number>(initialSegments.length);
  const startedAtRef = useRef<number>(0);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const chunkTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const durationTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const keepAliveTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const extractTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isExtractingRef = useRef(false);
  const pendingExtractRef = useRef(false);
  const mountedRef = useRef(true);
  const onExtractRef = useRef(onExtractReady);

  useEffect(() => {
    onExtractRef.current = onExtractReady;
  }, [onExtractReady]);

  // Sync hydrated initial segments when switching consultations
  useEffect(() => {
    segmentsRef.current = initialSegments;
    seqRef.current = initialSegments.length;
    const text = initialSegments.map((s) => s.text).join(" ").trim();
    setState((prev) => ({
      ...prev,
      segments: initialSegments,
      full_transcript: text,
      word_count: text ? text.split(/\s+/).length : 0,
      interim_text: "",
      error: null,
    }));
  }, [consultationId, initialSegments]);

  const runCoalescedExtract = useCallback(async () => {
    if (!onExtractRef.current) return;
    if (isExtractingRef.current) {
      pendingExtractRef.current = true;
      return;
    }
    const segs = segmentsRef.current;
    const full = segs.map((s) => s.text).join(" ").trim();
    if (!full) return;

    isExtractingRef.current = true;
    try {
      await onExtractRef.current(segs, full);
    } finally {
      isExtractingRef.current = false;
      if (pendingExtractRef.current) {
        pendingExtractRef.current = false;
        void runCoalescedExtract();
      }
    }
  }, []);

  const scheduleExtraction = useCallback(() => {
    if (!onExtractRef.current) return;
    if (extractTimerRef.current) clearTimeout(extractTimerRef.current);
    extractTimerRef.current = setTimeout(() => {
      void runCoalescedExtract();
    }, extractDebounceMs);
  }, [extractDebounceMs, runCoalescedExtract]);

  const persistSegment = useCallback(
    async (seg: TranscriptSegment, sequence: number, sourceType: "speech" | "typed") => {
      try {
        await fetch("/api/transcripts/upsert", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            consultationId,
            segmentId: seg.id,
            sequence: Math.min(999, Math.max(0, sequence)),
            text: seg.text,
            speaker: seg.speaker ?? "unknown",
            language: detectLanguageTag(seg.text),
            startMs: seg.timestamp,
            endMs: seg.timestamp + 500,
            sourceType,
          }),
        });
      } catch {
        // Offline tolerance: local transcript remains in UI state
      }
    },
    [consultationId]
  );

  const appendFinalSegment = useCallback(
    (
      rawText: string,
      opts?: { speaker?: "doctor" | "patient" | "unknown"; sourceType?: "speech" | "typed"; segmentId?: string }
    ) => {
      const text = rawText.trim();
      if (!text) return null;

      const sequence = seqRef.current;
      seqRef.current += 1;
      const seg: TranscriptSegment = {
        id: opts?.segmentId ?? crypto.randomUUID(),
        text,
        is_final: true,
        timestamp: startedAtRef.current ? Date.now() - startedAtRef.current : sequence * 3000,
        language: detectLanguageTag(text),
        speaker: opts?.speaker ?? "unknown",
      };

      const updated = [...segmentsRef.current, seg];
      segmentsRef.current = updated;
      const full = updated.map((s) => s.text).join(" ").trim();
      setState((prev) => ({
        ...prev,
        segments: updated,
        interim_text: "",
        full_transcript: full,
        word_count: full ? full.split(/\s+/).length : 0,
        detected_language: seg.language ?? prev.detected_language,
      }));

      void persistSegment(seg, sequence, opts?.sourceType ?? "speech");
      scheduleExtraction();
      return seg;
    },
    [persistSegment, scheduleExtraction]
  );

  const teardownMedia = useCallback(() => {
    if (durationTimerRef.current) {
      clearInterval(durationTimerRef.current);
      durationTimerRef.current = null;
    }
    if (chunkTimerRef.current) {
      clearInterval(chunkTimerRef.current);
      chunkTimerRef.current = null;
    }
    if (keepAliveTimerRef.current) {
      clearInterval(keepAliveTimerRef.current);
      keepAliveTimerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      try {
        recorderRef.current.stop();
      } catch {
        // Ignore stop race
      }
    }
    recorderRef.current = null;

    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: "CloseStream" }));
        }
        wsRef.current.close();
      } catch {
        // Ignore close error
      }
      wsRef.current = null;
    }

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, []);

  const startChunkedFallback = useCallback(
    async (stream: MediaStream, intervalMs = 2500) => {
      setMode("chunked");
      setIsConnecting(false);
      setState((prev) => ({ ...prev, is_recording: true, error: null }));

      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : "audio/webm";

      const flushSlice = async (blob: Blob) => {
        if (!blob || blob.size < 400 || !mountedRef.current) return;
        try {
          const form = new FormData();
          form.append("audio", blob, "chunk.webm");
          form.append("consultationId", consultationId);
          form.append("sequence", String(seqRef.current));
          const res = await fetch("/api/transcribe", { method: "POST", body: form });
          if (!res.ok) return;
          const json = (await res.json()) as {
            data?: { transcript?: string; text?: string };
            transcript?: string;
          };
          const transcript =
            json.data?.transcript ?? json.data?.text ?? json.transcript ?? "";
          if (transcript.trim()) {
            appendFinalSegment(transcript.trim(), { sourceType: "speech" });
          }
        } catch {
          // Non-fatal single chunk failure
        }
      };

      const startNewRecorder = () => {
        if (!stream.active) return;
        const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
        const chunks: Blob[] = [];
        rec.ondataavailable = (ev) => {
          if (ev.data.size > 0) chunks.push(ev.data);
        };
        rec.onstop = () => {
          const merged = new Blob(chunks, { type: mimeType });
          void flushSlice(merged);
        };
        rec.start();
        recorderRef.current = rec;
      };

      startNewRecorder();
      chunkTimerRef.current = setInterval(() => {
        const cur = recorderRef.current;
        if (cur && cur.state === "recording") {
          cur.stop();
          startNewRecorder();
        }
      }, intervalMs);
    },
    [appendFinalSegment, consultationId]
  );

  const startRecording = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setState((prev) => ({
        ...prev,
        error: "Microphone access is unavailable in this browser. You can still type transcript notes below.",
      }));
      return;
    }

    setIsConnecting(true);
    setState((prev) => ({ ...prev, error: null }));

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      startedAtRef.current = Date.now();
      durationTimerRef.current = setInterval(() => {
        if (!mountedRef.current) return;
        setState((prev) => ({
          ...prev,
          duration_ms: Date.now() - startedAtRef.current,
        }));
      }, 500);

      // Tier 2 / Tier 3 negotiation via POST /api/stt/token (no permanent key leak)
      const tokenRes = await fetch("/api/stt/token", { method: "POST" });
      if (!tokenRes.ok) {
        throw new Error("Unable to initialize speech transport");
      }
      const tokenData = (await tokenRes.json()) as {
        mode: "direct_ws" | "chunked" | "unconfigured";
        token?: string;
        wsUrl?: string;
        chunkIntervalMs?: number;
        reason?: string;
      };

      if (tokenData.mode === "unconfigured") {
        teardownMedia();
        setIsConnecting(false);
        setMode("idle");
        setState((prev) => ({
          ...prev,
          is_recording: false,
          error:
            tokenData.reason ||
            "Speech credentials are not configured (.env.local). Use manual transcript input to test AI extraction.",
        }));
        return;
      }

      if (tokenData.mode === "direct_ws" && tokenData.token && tokenData.wsUrl) {
        // Attempt direct Deepgram WS with 2s fallback timeout to chunked MediaRecorder
        const connected = await new Promise<boolean>((resolve) => {
          const ws = new WebSocket(tokenData.wsUrl!, ["token", tokenData.token!]);
          wsRef.current = ws;
          let settled = false;

          const fallbackTimer = setTimeout(() => {
            if (!settled) {
              settled = true;
              try {
                ws.close();
              } catch {
                // Ignore
              }
              wsRef.current = null;
              resolve(false);
            }
          }, 2000);

          ws.onopen = () => {
            if (settled) return;
            settled = true;
            clearTimeout(fallbackTimer);
            setMode("direct_ws");
            setIsConnecting(false);
            setState((prev) => ({ ...prev, is_recording: true, error: null }));

            const wsMimeType = MediaRecorder.isTypeSupported("audio/webm")
              ? "audio/webm"
              : undefined;
            const rec = new MediaRecorder(
              stream,
              wsMimeType ? { mimeType: wsMimeType } : undefined
            );
            recorderRef.current = rec;
            rec.ondataavailable = (event) => {
              if (event.data.size > 0 && ws.readyState === WebSocket.OPEN) {
                ws.send(event.data);
              }
            };
            rec.start(250);
            keepAliveTimerRef.current = setInterval(() => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: "KeepAlive" }));
              }
            }, 8000);
            resolve(true);
          };

          ws.onclose = () => {
            if (keepAliveTimerRef.current) {
              clearInterval(keepAliveTimerRef.current);
              keepAliveTimerRef.current = null;
            }
            // If direct WS drops unexpectedly while mic stream is still active, degrade to chunked fallback
            if (settled && streamRef.current && streamRef.current.active && wsRef.current === ws) {
              wsRef.current = null;
              if (recorderRef.current && recorderRef.current.state !== "inactive") {
                try {
                  recorderRef.current.stop();
                } catch {
                  // Ignore
                }
              }
              void startChunkedFallback(streamRef.current, tokenData.chunkIntervalMs ?? 2500);
            }
          };

          ws.onmessage = (msg) => {
            try {
              const payload = JSON.parse(String(msg.data)) as {
                is_final?: boolean;
                channel?: {
                  alternatives?: Array<{
                    transcript?: string;
                    words?: Array<{ speaker?: number }>;
                  }>;
                };
              };
              const alt = payload.channel?.alternatives?.[0];
              const transcript = alt?.transcript?.trim() ?? "";
              if (!transcript) return;
              if (payload.is_final) {
                const rawSpeaker = alt?.words?.[0]?.speaker;
                appendFinalSegment(transcript, {
                  speaker: normalizeSpeaker(rawSpeaker),
                  sourceType: "speech",
                });
              } else {
                setState((prev) => ({ ...prev, interim_text: transcript }));
              }
            } catch {
              // Ignore non-JSON frame
            }
          };

          ws.onerror = () => {
            if (!settled) {
              settled = true;
              clearTimeout(fallbackTimer);
              resolve(false);
            }
          };
        });

        if (connected) return;
      }

      // Tier 3 fallback: 2.5s chunked MediaRecorder -> POST /api/transcribe
      await startChunkedFallback(stream, tokenData.chunkIntervalMs ?? 2500);
    } catch (err) {
      teardownMedia();
      setIsConnecting(false);
      setMode("idle");
      setState((prev) => ({
        ...prev,
        is_recording: false,
        error: err instanceof Error ? err.message : "Failed to start audio capture.",
      }));
    }
  }, [appendFinalSegment, startChunkedFallback, teardownMedia]);

  const stopRecording = useCallback(() => {
    teardownMedia();
    setIsConnecting(false);
    setMode("idle");
    setState((prev) => ({
      ...prev,
      is_recording: false,
      interim_text: "",
    }));
  }, [teardownMedia]);

  const reset = useCallback(() => {
    teardownMedia();
    segmentsRef.current = [];
    seqRef.current = 0;
    startedAtRef.current = 0;
    setMode("idle");
    setState({
      segments: [],
      interim_text: "",
      full_transcript: "",
      is_recording: false,
      duration_ms: 0,
      word_count: 0,
      detected_language: "en",
      error: null,
    });
  }, [teardownMedia]);

  const addManualSegment = useCallback(
    (text: string, speaker: "doctor" | "patient" | "unknown" = "doctor") => {
      return appendFinalSegment(text, { speaker, sourceType: "typed" });
    },
    [appendFinalSegment]
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (extractTimerRef.current) clearTimeout(extractTimerRef.current);
      teardownMedia();
    };
  }, [teardownMedia]);

  return {
    ...state,
    isConnecting,
    mode,
    startRecording,
    stopRecording,
    reset,
    addManualSegment,
    triggerExtractionNow: runCoalescedExtract,
  };
}
