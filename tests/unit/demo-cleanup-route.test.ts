import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/internal/demo-cleanup/route";
import { getSupabaseAdminClient } from "@/lib/supabase-server";
import { drainDemoStorageCleanupQueue } from "@/lib/server/demo/session";

vi.mock("@/lib/supabase-server", () => ({ getSupabaseAdminClient: vi.fn() }));
vi.mock("@/lib/server/demo/session", () => ({
  drainDemoStorageCleanupQueue: vi.fn(),
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("POST /api/internal/demo-cleanup", () => {
  it("fails closed with 503 when CRON_SECRET is not configured", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const res = await POST(new Request("http://localhost:3000/api/internal/demo-cleanup", { method: "POST" }));
    expect(res.status).toBe(503);
  });

  it("rejects missing or invalid bearer tokens with 401", async () => {
    vi.stubEnv("CRON_SECRET", "super-secret-cron-token-12345");
    const missing = await POST(new Request("http://localhost:3000/api/internal/demo-cleanup", { method: "POST" }));
    expect(missing.status).toBe(401);

    const wrong = await POST(
      new Request("http://localhost:3000/api/internal/demo-cleanup", {
        method: "POST",
        headers: { authorization: "Bearer wrong-secret-token-12345" },
      })
    );
    expect(wrong.status).toBe(401);
  });

  it("runs bounded cleanup sweep and storage drain with valid CRON_SECRET", async () => {
    vi.stubEnv("CRON_SECRET", "super-secret-cron-token-12345");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-key");
    vi.mocked(getSupabaseAdminClient).mockReturnValue({
      rpc: vi.fn().mockResolvedValue({ data: { processed: 2 }, error: null }),
    } as unknown as ReturnType<typeof getSupabaseAdminClient>);
    vi.mocked(drainDemoStorageCleanupQueue).mockResolvedValue({ processed: 1, deleted: 1, failed: 0 });

    const res = await POST(
      new Request("http://localhost:3000/api/internal/demo-cleanup", {
        method: "POST",
        headers: { authorization: "Bearer super-secret-cron-token-12345" },
      })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      processedSessions: 2,
      storage: { processed: 1, deleted: 1, failed: 0 },
    });
  });
});
