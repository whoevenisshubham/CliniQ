import { timingSafeEqual } from "node:crypto";
import { getSupabaseAdminClient } from "@/lib/supabase-server";
import { drainDemoStorageCleanupQueue } from "@/lib/server/demo/session";
import { errorResponse, HttpError, privateJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function verifyCronSecret(request: Request): void {
  const configured = process.env.CRON_SECRET;
  if (!configured || configured.trim().length < 16) {
    throw new HttpError(503, "CRON_NOT_CONFIGURED", "Internal cleanup secret is not configured.");
  }
  const authHeader = request.headers.get("authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const a = Buffer.from(token);
  const b = Buffer.from(configured.trim());
  if (!token || a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new HttpError(401, "UNAUTHORIZED", "Invalid cleanup authorization.");
  }
}

export async function POST(request: Request) {
  try {
    verifyCronSecret(request);
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
      throw new HttpError(503, "DEPENDENCY_UNAVAILABLE", "Database configuration unavailable.");
    }
    const admin = getSupabaseAdminClient();
    const { data: expiredRes, error: expiredErr } = await admin.rpc("cleanup_expired_demo_sessions", {
      p_limit: 25,
    });
    if (expiredErr) {
      throw new HttpError(503, "CLEANUP_FAILED", "Expired demo session sweep failed.");
    }
    const storageRes = await drainDemoStorageCleanupQueue("cron-demo-cleanup", 25);
    const processedSessions =
      expiredRes && typeof expiredRes === "object" && "processed" in expiredRes
        ? Number((expiredRes as { processed?: unknown }).processed ?? 0)
        : 0;

    return privateJson({
      ok: true,
      processedSessions,
      storage: storageRes,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
