import { afterEach, describe, expect, it, vi } from "vitest";
import { broadcastQueueChange } from "@/lib/server/realtime/queue-broadcast";
import { drainDemoStorageCleanupQueue } from "@/lib/server/demo/session";
import { getSupabaseAdminClient } from "@/lib/supabase-server";
import { parseCleanupCliArgs, extractSupabaseProjectRef } from "../../scripts/demo-cleanup.mjs";
import {
  evaluateProviderPreflight,
  isAllowlistedPreviewOrigin,
  isExactLivePreviewOrigin,
  runBoundedLiveProbes,
  validateLiveProviderFlags,
  LIVE_PREVIEW_ORIGIN,
  LIVE_PREVIEW_REF,
} from "../../scripts/provider-acceptance.mjs";
import { validateRealtimeAcceptanceConfig } from "../../scripts/realtime-acceptance.mjs";

vi.mock("@/lib/supabase-server", () => ({ getSupabaseAdminClient: vi.fn() }));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("M8.1 Realtime httpSend, Storage acks, CLI target protection & provider preflight", () => {
  it("distinguishes broadcast accepted, rejected, timeout, network_error, and unconfigured", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    expect(await broadcastQueueChange("ws-1", { type: "queue_updated" })).toEqual({ status: "unconfigured" });

    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role");

    const removeChannel = vi.fn().mockResolvedValue("ok");
    const httpSend = vi.fn();
    const channel = vi.fn(() => ({ httpSend }));
    vi.mocked(getSupabaseAdminClient).mockReturnValue({ channel, removeChannel } as unknown as ReturnType<typeof getSupabaseAdminClient>);

    httpSend.mockResolvedValueOnce({ success: true });
    expect(await broadcastQueueChange("ws-1", { type: "queue_updated" })).toEqual({ status: "accepted" });
    expect(channel).toHaveBeenCalledWith("clinic-queue:ws-1", { config: { private: true } });

    httpSend.mockResolvedValueOnce({ success: false, error: "403 Forbidden" });
    expect(await broadcastQueueChange("ws-1", { type: "queue_updated" })).toEqual({ status: "rejected", reason: "BROADCAST_REJECTED" });

    httpSend.mockResolvedValueOnce({ success: false, error: "Request timeout" });
    expect(await broadcastQueueChange("ws-1", { type: "queue_updated" })).toEqual({ status: "timeout" });

    httpSend.mockRejectedValueOnce(new Error("ECONNRESET"));
    expect(await broadcastQueueChange("ws-1", { type: "queue_updated" })).toEqual({ status: "network_error" });
  });

  it("counts Storage cleanup deleted only when DB completion ack returns updated=true", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role");

    const id1 = "10000000-0000-4000-8000-000000000001";
    const id2 = "10000000-0000-4000-8000-000000000002";
    const tok1 = "20000000-0000-4000-8000-000000000001";
    const obj = `${id1}/${tok1}`;

    const rpc = vi.fn()
      .mockResolvedValueOnce({
        data: [
          { id: id1, claim_token: tok1, bucket_id: "clinical-documents", object_key: obj },
          { id: id2, claim_token: tok1, bucket_id: "clinical-documents", object_key: obj },
        ],
        error: null,
      })
      .mockResolvedValueOnce({ data: { updated: true }, error: null })
      .mockResolvedValueOnce({ data: { updated: false, reason: "STALE_CLAIM" }, error: null });

    const remove = vi.fn().mockResolvedValue({ data: [], error: null });
    vi.mocked(getSupabaseAdminClient).mockReturnValue({
      rpc,
      storage: { from: () => ({ remove }) },
    } as unknown as ReturnType<typeof getSupabaseAdminClient>);

    const res = await drainDemoStorageCleanupQueue("w-test", 10);
    expect(res).toEqual({ processed: 2, deleted: 1, failed: 0, ambiguous: 1 });
  });

  it("enforces strict CLI target project-ref, UUID validation, and duplicate rejection", () => {
    expect(() => parseCleanupCliArgs([])).toThrow("PROJECT_REF_REQUIRED");
    expect(() => parseCleanupCliArgs(["--project-ref=prod-ref"])).toThrow("UNALLOWED_PROJECT_REF");
    expect(() => parseCleanupCliArgs(["--project-ref=vjlbulywfkixfdsibqgc", "--unknown"])).toThrow("UNKNOWN_CLI_FLAG");
    expect(() => parseCleanupCliArgs(["--project-ref=vjlbulywfkixfdsibqgc", "--apply"])).toThrow("CONFIRM_REF_MISMATCH");
    expect(() =>
      parseCleanupCliArgs(["--project-ref=vjlbulywfkixfdsibqgc", "--apply", "--confirm-ref=vjlbulywfkixfdsibqgc", "--ids=not-uuid"])
    ).toThrow("INVALID_UUID_IDS");
    expect(() =>
      parseCleanupCliArgs([
        "--project-ref=vjlbulywfkixfdsibqgc",
        "--apply",
        "--confirm-ref=vjlbulywfkixfdsibqgc",
        "--ids=10000000-0000-4000-8000-000000000001,10000000-0000-4000-8000-000000000001",
      ])
    ).toThrow("DUPLICATE_IDS_REJECTED");

    expect(extractSupabaseProjectRef("https://vjlbulywfkixfdsibqgc.supabase.co")).toBe("vjlbulywfkixfdsibqgc");
    expect(extractSupabaseProjectRef("http://127.0.0.1:54321")).toBeNull();
  });

  it("validates preview host allowlist and provider preflight missing/invalid checks", () => {
    expect(isAllowlistedPreviewOrigin("https://cliniq-v2-preview.vercel.app")).toBe(true);
    expect(isAllowlistedPreviewOrigin("http://localhost:3000")).toBe(true);
    expect(isAllowlistedPreviewOrigin("https://evil-vercel.app")).toBe(false);
    expect(isAllowlistedPreviewOrigin("http://cliniq-v2-preview.vercel.app")).toBe(false);

    const missing = evaluateProviderPreflight({ NODE_ENV: "production" });
    expect(missing.hasFailure).toBe(true);
    expect(missing.hasSchedulingBlocker).toBe(true);
    expect(missing.statuses.supabase).toBe("MISSING");
    expect(missing.statuses.demoSessionSecret).toBe("MISSING");
    expect(missing.statuses.cronSecret).toBe("MISSING");

    // Missing CRON_SECRET surfaces as a scheduledCleanup blocker without failing provider connectivity readiness
    const missingCronOnly = evaluateProviderPreflight({
      NODE_ENV: "production",
      NEXT_PUBLIC_SUPABASE_URL: `https://${LIVE_PREVIEW_REF}.supabase.co`,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key",
      SUPABASE_SERVICE_ROLE_KEY: "service-role",
      DEMO_SESSION_SECRET: "d".repeat(32),
      APP_ORIGIN: LIVE_PREVIEW_ORIGIN,
      DEEPGRAM_API_KEY: "dg-secret-key",
      GROQ_API_KEY: "gsk_secret123456",
    });
    expect(missingCronOnly.hasFailure).toBe(false);
    expect(missingCronOnly.hasSchedulingBlocker).toBe(true);
    expect(missingCronOnly.categories.providerConnectivity.ready).toBe(true);
    expect(missingCronOnly.categories.scheduledCleanup.ready).toBe(false);
    expect(missingCronOnly.categories.scheduledCleanup.blocker).toBe("CRON_SECRET_MISSING");
  });

  it("enforces M8.2 crash/timeout safety in drainDemoStorageCleanupQueue without dropping remaining items", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role");

    const id1 = "10000000-0000-4000-8000-000000000011";
    const id2 = "10000000-0000-4000-8000-000000000012";
    const id3 = "10000000-0000-4000-8000-000000000013";
    const tok1 = "20000000-0000-4000-8000-000000000011";
    const obj1 = `${id1}/${tok1}`;
    const obj2 = `${id2}/${tok1}`;
    const obj3 = `${id3}/${tok1}`;

    const rpc = vi.fn(async (fn: string, params: Record<string, unknown>) => {
      if (fn === "claim_demo_storage_cleanup") {
        expect(params.p_limit).toBe(5);
        return {
          data: [
            { id: id1, claim_token: tok1, bucket_id: "clinical-documents", object_key: obj1 },
            { id: id2, claim_token: tok1, bucket_id: "clinical-documents", object_key: obj2 },
            { id: id3, claim_token: tok1, bucket_id: "clinical-documents", object_key: obj3 },
          ],
          error: null,
        };
      }
      if (params.p_id === id1) return { data: { updated: true }, error: null };
      if (params.p_id === id2) return { data: null, error: { message: "DB connection dropped" } };
      return { data: { updated: true }, error: null };
    });

    const remove = vi.fn(async ([key]: string[]) => {
      if (key === obj1) throw new Error("Socket hang up");
      return { data: [], error: null };
    });

    vi.mocked(getSupabaseAdminClient).mockReturnValue({
      rpc,
      storage: { from: () => ({ remove }) },
    } as unknown as ReturnType<typeof getSupabaseAdminClient>);

    const res = await drainDemoStorageCleanupQueue("w-crash-test");
    expect(res).toEqual({ processed: 3, deleted: 1, failed: 1, ambiguous: 1 });
  });

  it("validates M8.2 live acceptance refusal guards for Realtime and Providers", () => {
    const dry = validateRealtimeAcceptanceConfig({}, false);
    expect(dry.ok).toBe(true);
    expect(dry.externalRealtimeCalls).toBe(0);

    expect(validateRealtimeAcceptanceConfig({}, true)).toMatchObject({
      ok: false,
      code: "MISSING_OPT_IN_FLAG",
    });
    expect(
      validateRealtimeAcceptanceConfig({ ENABLE_REMOTE_REALTIME_ACCEPTANCE: "true" }, true)
    ).toMatchObject({ ok: false, code: "MISSING_MUTATION_CONFIRMATION" });
    expect(
      validateRealtimeAcceptanceConfig(
        {
          ENABLE_REMOTE_REALTIME_ACCEPTANCE: "true",
          CONFIRM_REMOTE_SYNTHETIC_MUTATION: "true",
          NEXT_PUBLIC_SUPABASE_URL: "https://wrongproject.supabase.co",
        },
        true
      )
    ).toMatchObject({ ok: false, code: "NON_ALLOWLISTED_PROJECT_REF" });

    const preflight = evaluateProviderPreflight({ NODE_ENV: "production" });
    expect(validateLiveProviderFlags({}, preflight)).toMatchObject({
      ok: false,
      code: "MISSING_LIVE_FLAG",
    });
    expect(
      validateLiveProviderFlags({ ENABLE_LIVE_PROVIDER_ACCEPTANCE: "true" }, preflight)
    ).toMatchObject({ ok: false, code: "MISSING_SPEND_CONFIRMATION" });
  });

  it("enforces exact preview origin and project ref for M8.3 live provider acceptance & truthful probe taxonomy", async () => {
    expect(isExactLivePreviewOrigin(LIVE_PREVIEW_ORIGIN)).toBe(true);
    expect(isExactLivePreviewOrigin("http://localhost:3000")).toBe(false);
    expect(isExactLivePreviewOrigin("https://cliniq-v2-preview.vercel.app")).toBe(false);

    const validLiveEnv = {
      NODE_ENV: "production",
      NEXT_PUBLIC_SUPABASE_URL: `https://${LIVE_PREVIEW_REF}.supabase.co`,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key",
      SUPABASE_SERVICE_ROLE_KEY: "service-role",
      DEMO_SESSION_SECRET: "d".repeat(32),
      CRON_SECRET: "c".repeat(16),
      APP_ORIGIN: LIVE_PREVIEW_ORIGIN,
      DEEPGRAM_API_KEY: "dg-secret-key",
      GROQ_API_KEY: "gsk_secret123456",
      ENABLE_LIVE_PROVIDER_ACCEPTANCE: "true",
      CONFIRM_LIVE_PROVIDER_SPEND: "true",
    };
    const okPreflight = evaluateProviderPreflight(validLiveEnv);
    expect(validateLiveProviderFlags(validLiveEnv, okPreflight)).toEqual({ ok: true });

    expect(
      validateLiveProviderFlags(
        { ...validLiveEnv, NEXT_PUBLIC_SUPABASE_URL: "https://wrongref1234567890.supabase.co" },
        okPreflight
      )
    ).toMatchObject({ ok: false, code: "NON_LIVE_PREVIEW_PROJECT_REF" });

    expect(
      validateLiveProviderFlags(
        validLiveEnv,
        evaluateProviderPreflight({ ...validLiveEnv, APP_ORIGIN: "http://localhost:3000" })
      )
    ).toMatchObject({ ok: false, code: "NON_LIVE_PREVIEW_ORIGIN" });

    expect(
      validateLiveProviderFlags(
        validLiveEnv,
        evaluateProviderPreflight({ ...validLiveEnv, APP_ORIGIN: "https://cliniq-v2-preview.vercel.app" })
      )
    ).toMatchObject({ ok: false, code: "NON_LIVE_PREVIEW_ORIGIN" });

    // Bounded probes never claim E2E extraction/STT/OCR/OAuth and handle 401/404/429/timeout safely
    const mockFetch = vi.fn(async (url: string) => {
      if (url.includes("api.deepgram.com")) return new Response("{}", { status: 200 });
      if (url.includes("chat/completions")) return new Response("Rate limit gsk_secret123456", { status: 429 });
      return new Response("Missing", { status: 404 });
    });

    const probeResult = await runBoundedLiveProbes(validLiveEnv, okPreflight, { fetcher: mockFetch });
    expect(probeResult.anyFailed).toBe(true);
    expect(probeResult.probes.deepgram_api_credentials.status).toBe("PASS");
    expect(probeResult.probes.groq_text_completion).toMatchObject({
      status: "FAIL",
      category: "RATE_LIMIT",
      httpStatus: 429,
      incursSpend: true,
    });
    expect(probeResult.probes.groq_ocr_model_discovery).toMatchObject({
      status: "FAIL",
      category: "MODEL_UNAVAILABLE",
      httpStatus: 404,
    });
    // Untested end-to-end capabilities stay NOT_RUN regardless
    expect(probeResult.probes.deepgram_stt_e2e.status).toBe("NOT_RUN");
    expect(probeResult.probes.groq_clinical_extraction_e2e.status).toBe("NOT_RUN");
    expect(probeResult.probes.groq_ocr_inference_e2e.status).toBe("NOT_RUN");
    expect(probeResult.probes.google_oauth_roundtrip.status).toBe("NOT_RUN");

    // Disabled optional provider skips remote call cleanly; network/timeout yields INCONCLUSIVE
    const disabledEnv = { ...validLiveEnv, SPEECH_ENABLED: "false", OCR_ENABLED: "false" };
    const timeoutFetch = vi.fn(async () => {
      const err = new Error("Aborted");
      err.name = "AbortError";
      throw err;
    });
    const timeoutResult = await runBoundedLiveProbes(disabledEnv, evaluateProviderPreflight(disabledEnv), {
      fetcher: timeoutFetch,
    });
    expect(timeoutResult.probes.deepgram_api_credentials.status).toBe("SKIPPED_DISABLED");
    expect(timeoutResult.probes.groq_ocr_model_discovery.status).toBe("SKIPPED_DISABLED");
    expect(timeoutResult.probes.groq_text_completion).toMatchObject({
      status: "INCONCLUSIVE",
      category: "TIMEOUT",
    });
  });

  it("handles M8.3 Storage timeout as ambiguous without fake fail/delete ack, treats 404 as absent, and bounds concurrency", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role");

    const ids = Array.from({ length: 5 }, (_, i) => `30000000-0000-4000-8000-00000000000${i + 1}`);
    const tok = "40000000-0000-4000-8000-000000000001";
    const rpc = vi.fn(async (fn: string, params: Record<string, unknown>) => {
      if (fn === "claim_demo_storage_cleanup") {
        return {
          data: ids.map((id) => ({
            id,
            claim_token: tok,
            bucket_id: "clinical-documents",
            object_key: `${id}/${tok}`,
          })),
          error: null,
        };
      }
      // Ack rejects for id[3]
      if (params.p_id === ids[3]) throw new Error("Ack transport drop");
      // Timeout row id[0] must NEVER invoke complete_demo_storage_cleanup!
      expect(params.p_id).not.toBe(ids[0]);
      return { data: { updated: true }, error: null };
    });

    let activeInFlight = 0;
    let peakConcurrency = 0;
    const remove = vi.fn(async ([key]: string[]) => {
      activeInFlight += 1;
      peakConcurrency = Math.max(peakConcurrency, activeInFlight);
      try {
        // Row 0 exceeds 30ms timeout then finishes late
        if (key.startsWith(ids[0])) {
          await new Promise((r) => setTimeout(r, 90));
          return { data: [], error: null };
        }
        // Row 1 returns 404 Not Found -> treated cleanly as already absent (deleted)
        if (key.startsWith(ids[1])) {
          return { data: null, error: { statusCode: "404", message: "Object not found" } };
        }
        // Row 2 returns explicit non-404 error -> failed
        if (key.startsWith(ids[2])) {
          return { data: null, error: { statusCode: "500", message: "Storage backend fault" } };
        }
        await new Promise((r) => setTimeout(r, 5));
        return { data: [], error: null };
      } finally {
        activeInFlight -= 1;
      }
    });

    vi.mocked(getSupabaseAdminClient).mockReturnValue({
      rpc,
      storage: { from: () => ({ remove }) },
    } as unknown as ReturnType<typeof getSupabaseAdminClient>);

    const res = await drainDemoStorageCleanupQueue("w-m8-3", 5, 30);
    // id[0]: timeout -> ambiguous; id[1]: 404 -> deleted; id[2]: 500 -> failed; id[3]: ack threw -> ambiguous; id[4]: ok -> deleted
    expect(res).toEqual({ processed: 5, deleted: 2, failed: 1, ambiguous: 2 });
    expect(peakConcurrency).toBeLessThanOrEqual(2);
    // Allow late row 0 promise to settle cleanly so zero unhandled rejection occurs
    await new Promise((r) => setTimeout(r, 80));
  });
});
