import { afterEach, describe, expect, it, vi } from "vitest";
import { broadcastQueueChange } from "@/lib/server/realtime/queue-broadcast";
import { drainDemoStorageCleanupQueue } from "@/lib/server/demo/session";
import { getSupabaseAdminClient } from "@/lib/supabase-server";
import { parseCleanupCliArgs, extractSupabaseProjectRef } from "../../scripts/demo-cleanup.mjs";
import {
  evaluateProviderPreflight,
  isAllowlistedPreviewOrigin,
  validateLiveProviderFlags,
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
    expect(missing.statuses.supabase).toBe("MISSING");
    expect(missing.statuses.demoSessionSecret).toBe("MISSING");
    expect(missing.statuses.cronSecret).toBe("MISSING");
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
});
