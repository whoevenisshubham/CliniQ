import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getSupabaseAdminClient } from "@/lib/supabase-server";
import { HttpError } from "@/lib/server/http";

export const DEMO_COOKIE_NAME = "cliniq_demo_sid";

function hmacSecret(): string {
  const configured = process.env.DEMO_SESSION_SECRET;
  if (configured && configured.trim().length >= 32) {
    return configured.trim();
  }
  if (process.env.NODE_ENV === "production") {
    if (process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.SUPABASE_SERVICE_ROLE_KEY.length >= 32) {
      return createHash("sha256")
        .update(`cliniq-demo-hmac:${process.env.SUPABASE_SERVICE_ROLE_KEY}`)
        .digest("hex");
    }
    throw new HttpError(503, "DEMO_CONFIG_REQUIRED", "DEMO_SESSION_SECRET is required in production.");
  }
  return (
    process.env.DEMO_SESSION_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "cliniq-local-demo-hmac-fallback"
  );
}

export function demoCookieOptions(expiresAt?: string) {
  const parsedExpiry = expiresAt ? Date.parse(expiresAt) : Number.NaN;
  const maxAge = Number.isFinite(parsedExpiry)
    ? Math.max(60, Math.floor((parsedExpiry - Date.now()) / 1000))
    : 120 * 60;
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production" || (process.env.APP_ORIGIN?.startsWith("https://") ?? false),
    path: "/",
    maxAge,
  };
}

export function extractAuthSessionId(accessToken: string | null | undefined): string | null {
  if (!accessToken || typeof accessToken !== "string") return null;
  const parts = accessToken.split(".");
  if (parts.length < 2) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as { session_id?: unknown };
    return typeof payload.session_id === "string" && payload.session_id.length > 0 ? payload.session_id : null;
  } catch {
    return null;
  }
}

export function hashDemoToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function signDemoCookie(sessionId: string, token: string): string {
  const payload = `${sessionId}.${token}`;
  const sig = createHmac("sha256", hmacSecret()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function parseAndVerifyDemoCookie(raw: string | undefined): { sessionId: string; tokenHash: string } | null {
  if (!raw || typeof raw !== "string") return null;
  const parts = raw.split(".");
  if (parts.length !== 3) return null;
  const [sessionId, token, sig] = parts;
  if (!/^[0-9a-f-]{36}$/i.test(sessionId) || !token || token.length < 16 || !sig) return null;
  const payload = `${sessionId}.${token}`;
  let expected: string;
  try {
    expected = createHmac("sha256", hmacSecret()).update(payload).digest("base64url");
  } catch {
    return null;
  }
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return { sessionId, tokenHash: hashDemoToken(token) };
}

export function isDemoAccountEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return email.toLowerCase().endsWith("@cliniq.demo");
}

export async function provisionIsolatedDemoSession(params: {
  userId: string;
  authUserId: string;
  role: string;
  authSessionId?: string | null;
}): Promise<{ sessionId: string; workspaceId: string; cookieValue: string; expiresAt: string; idleExpiresAt: string } | null> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return null;
  }
  const admin = getSupabaseAdminClient();
  const rawToken = randomBytes(24).toString("base64url");
  const tokenHash = hashDemoToken(rawToken);

  const { data, error } = await admin.rpc("provision_demo_session", {
    p_owner_user_id: params.userId,
    p_owner_auth_user_id: params.authUserId,
    p_role: params.role,
    p_session_token_hash: tokenHash,
    p_ttl_minutes: 120,
    p_idle_minutes: 30,
    p_auth_session_id: params.authSessionId ?? null,
  });

  if (error || !data || typeof data !== "object") {
    return null;
  }
  const res = data as { sessionId?: string; workspaceId?: string; expiresAt?: string; idleExpiresAt?: string };
  if (!res.sessionId || !res.workspaceId) return null;

  return {
    sessionId: res.sessionId,
    workspaceId: res.workspaceId,
    cookieValue: signDemoCookie(res.sessionId, rawToken),
    expiresAt: res.expiresAt ?? new Date(Date.now() + 120 * 60_000).toISOString(),
    idleExpiresAt: res.idleExpiresAt ?? new Date(Date.now() + 30 * 60_000).toISOString(),
  };
}

export async function validateAndTouchDemoSession(params: {
  userId: string;
  cookieValue: string;
}): Promise<{ valid: true; sessionId: string; workspaceId: string; expiresAt: string; idleExpiresAt: string } | { valid: false; reason: string }> {
  const parsed = parseAndVerifyDemoCookie(params.cookieValue);
  if (!parsed) {
    return { valid: false, reason: "INVALID_DEMO_COOKIE" };
  }
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { valid: false, reason: "DEMO_SERVICE_UNAVAILABLE" };
  }
  const admin = getSupabaseAdminClient();
  const { data, error } = await admin.rpc("touch_demo_session", {
    p_session_id: parsed.sessionId,
    p_owner_user_id: params.userId,
    p_token_hash: parsed.tokenHash,
  });
  if (error || !data || typeof data !== "object") {
    return { valid: false, reason: "DEMO_SESSION_UNAVAILABLE" };
  }
  const res = data as { valid?: boolean; sessionId?: string; workspaceId?: string; expiresAt?: string; idleExpiresAt?: string; reason?: string };
  if (!res.valid || !res.sessionId || !res.workspaceId) {
    return { valid: false, reason: res.reason ?? "DEMO_SESSION_EXPIRED" };
  }
  return {
    valid: true,
    sessionId: res.sessionId,
    workspaceId: res.workspaceId,
    expiresAt: res.expiresAt ?? "",
    idleExpiresAt: res.idleExpiresAt ?? "",
  };
}

export async function retireIsolatedDemoSession(params: {
  userId: string;
  cookieValue: string | undefined;
}): Promise<boolean> {
  if (!params.cookieValue || !process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return false;
  }
  const parsed = parseAndVerifyDemoCookie(params.cookieValue);
  if (!parsed) return false;
  const admin = getSupabaseAdminClient();
  const { error } = await admin.rpc("retire_demo_session", {
    p_session_id: parsed.sessionId,
    p_owner_user_id: params.userId,
  });
  return !error;
}

export async function resetIsolatedDemoSession(params: {
  userId: string;
  authUserId: string;
  role: string;
  authSessionId?: string | null;
  currentCookieValue?: string;
}): Promise<
  | { status: "ok"; session: NonNullable<Awaited<ReturnType<typeof provisionIsolatedDemoSession>>> }
  | { status: "conflict"; reason: string }
  | { status: "error" }
> {
  if (params.currentCookieValue && process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    const parsed = parseAndVerifyDemoCookie(params.currentCookieValue);
    if (parsed) {
      const admin = getSupabaseAdminClient();
      const { data: row } = await admin
        .from("demo_sessions")
        .select("id,owner_user_id,workspace_id,status")
        .eq("id", parsed.sessionId)
        .maybeSingle();

      if (row && row.owner_user_id === params.userId && row.status === "active") {
        // Check for in-flight clinical work before retiring/rotating (never force-kill active work)
        const graceCutoff = new Date(Date.now() - 5 * 60_000).toISOString();
        const { count: activeConsultCount } = await admin
          .from("consultations")
          .select("id", { count: "exact", head: true })
          .eq("workspace_id", row.workspace_id)
          .eq("status", "active")
          .gte("started_at", graceCutoff);

        if ((activeConsultCount ?? 0) > 0) {
          return { status: "conflict", reason: "ACTIVE_CONSULTATION_GRACE" };
        }

        const { data: wsConsults } = await admin
          .from("consultations")
          .select("id")
          .eq("workspace_id", row.workspace_id);
        const wsConsultIds = (wsConsults ?? []).map((c) => c.id);
        if (wsConsultIds.length > 0) {
          const { count: activeSpeechCount } = await admin
            .from("speech_operations")
            .select("id", { count: "exact", head: true })
            .in("consultation_id", wsConsultIds)
            .eq("status", "transmitting");
          if ((activeSpeechCount ?? 0) > 0) {
            return { status: "conflict", reason: "ACTIVE_SPEECH_OPERATION" };
          }
        }

        const { data: wsPatients } = await admin
          .from("patients")
          .select("id")
          .eq("demo_workspace_id", row.workspace_id);
        const wsPatientIds = (wsPatients ?? []).map((p) => p.id);
        if (wsPatientIds.length > 0) {
          const { data: wsDocs } = await admin
            .from("documents")
            .select("id")
            .in("patient_id", wsPatientIds);
          const wsDocIds = (wsDocs ?? []).map((d) => d.id);
          if (wsDocIds.length > 0) {
            const { count: activeJobsCount } = await admin
              .from("document_jobs")
              .select("id", { count: "exact", head: true })
              .in("document_id", wsDocIds)
              .in("status", ["queued", "running"]);
            if ((activeJobsCount ?? 0) > 0) {
              return { status: "conflict", reason: "ACTIVE_DOCUMENT_JOB" };
            }
          }
        }

        // Safely retire old session (no p_force: true); expired sessions are later swept by cleanup_expired_demo_sessions
        await admin.rpc("retire_demo_session", {
          p_session_id: parsed.sessionId,
          p_owner_user_id: params.userId,
        });
      }
    }
  }

  const next = await provisionIsolatedDemoSession({
    userId: params.userId,
    authUserId: params.authUserId,
    role: params.role,
    authSessionId: params.authSessionId,
  });
  if (!next) return { status: "error" };
  return { status: "ok", session: next };
}

export async function drainDemoStorageCleanupQueue(limit = 25): Promise<{ processed: number; deleted: number; failed: number }> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { processed: 0, deleted: 0, failed: 0 };
  }
  const admin = getSupabaseAdminClient();
  const { data: pending } = await admin
    .from("demo_storage_cleanup_queue")
    .select("id,bucket_id,object_key,attempts")
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(Math.max(1, Math.min(limit, 100)));

  if (!pending?.length) return { processed: 0, deleted: 0, failed: 0 };

  let deleted = 0;
  let failed = 0;
  for (const row of pending) {
    const { error } = await admin.storage.from(row.bucket_id).remove([row.object_key]);
    if (error) {
      failed += 1;
      await admin
        .from("demo_storage_cleanup_queue")
        .update({
          status: row.attempts + 1 >= 3 ? "failed" : "pending",
          attempts: row.attempts + 1,
          error_code: error.message.slice(0, 80),
        })
        .eq("id", row.id);
    } else {
      deleted += 1;
      await admin
        .from("demo_storage_cleanup_queue")
        .update({
          status: "deleted",
          attempts: row.attempts + 1,
          processed_at: new Date().toISOString(),
        })
        .eq("id", row.id);
    }
  }
  return { processed: pending.length, deleted, failed };
}
