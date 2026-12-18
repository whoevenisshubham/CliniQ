import { afterEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/internal/demo-cleanup/route";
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

describe("GET & POST /api/internal/demo-cleanup", () => {
  it("fails closed with 503 on both GET and POST when CRON_SECRET is absent", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await GET(new Request("http://localhost:3000/api/internal/demo-cleanup"))).status).toBe(503);
    expect((await POST(new Request("http://localhost:3000/api/internal/demo-cleanup", { method: "POST" }))).status).toBe(503);
  });

  it("rejects missing or invalid bearer tokens on GET and POST with 401", async () => {
    vi.stubEnv("CRON_SECRET", "super-secret-cron-token-12345");
    expect((await GET(new Request("http://localhost:3000/api/internal/demo-cleanup"))).status).toBe(401);
    expect(
      (
        await GET(
          new Request("http://localhost:3000/api/internal/demo-cleanup", {
            headers: { authorization: "Bearer wrong-secret-token-12345" },
          })
        )
      ).status
    ).toBe(401);
    expect(
      (
        await POST(
          new Request("http://localhost:3000/api/internal/demo-cleanup", {
            method: "POST",
            headers: { authorization: "Bearer wrong-secret-token-12345" },
          })
        )
      ).status
    ).toBe(401);
  });

  it("returns 503 when expired cleanup RPC errors", async () => {
    vi.stubEnv("CRON_SECRET", "super-secret-cron-token-12345");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-key");
    vi.mocked(getSupabaseAdminClient).mockReturnValue({
      rpc: vi.fn().mockResolvedValue({ data: null, error: new Error("db error") }),
    } as unknown as ReturnType<typeof getSupabaseAdminClient>);

    const res = await GET(
      new Request("http://localhost:3000/api/internal/demo-cleanup", {
        headers: { authorization: "Bearer super-secret-cron-token-12345" },
      })
    );
    expect(res.status).toBe(503);
  });

  it("runs bounded cleanup on valid GET and POST and reports partial storage failure accurately", async () => {
    vi.stubEnv("CRON_SECRET", "super-secret-cron-token-12345");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-key");
    vi.mocked(getSupabaseAdminClient).mockReturnValue({
      rpc: vi.fn().mockResolvedValue({ data: { processed: 2 }, error: null }),
    } as unknown as ReturnType<typeof getSupabaseAdminClient>);
    vi.mocked(drainDemoStorageCleanupQueue).mockResolvedValueOnce({ processed: 1, deleted: 1, failed: 0, ambiguous: 0 });

    const getRes = await GET(
      new Request("http://localhost:3000/api/internal/demo-cleanup", {
        headers: { authorization: "Bearer super-secret-cron-token-12345" },
      })
    );
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toEqual({
      ok: true,
      partial: false,
      processedSessions: 2,
      storage: { processed: 1, deleted: 1, failed: 0, ambiguous: 0 },
    });

    vi.mocked(drainDemoStorageCleanupQueue).mockResolvedValueOnce({ processed: 2, deleted: 1, failed: 1, ambiguous: 0 });
    const postRes = await POST(
      new Request("http://localhost:3000/api/internal/demo-cleanup", {
        method: "POST",
        headers: { authorization: "Bearer super-secret-cron-token-12345" },
      })
    );
    expect(postRes.status).toBe(200);
    expect(await postRes.json()).toEqual({
      ok: false,
      partial: true,
      processedSessions: 2,
      storage: { processed: 2, deleted: 1, failed: 1, ambiguous: 0 },
    });
  });
});
