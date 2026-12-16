import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getSupabaseAdminClient } from "@/lib/supabase-server";

export const DEMO_COOKIE_NAME = "cliniq_demo_sid";

function hmacSecret(): string {
  return (
    process.env.DEMO_SESSION_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "cliniq-local-demo-hmac-fallback"
  );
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
  const expected = createHmac("sha256", hmacSecret()).update(payload).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return { sessionId, tokenHash: hashDemoToken(token) };
}

export function isDemoAccountEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const lower = email.toLowerCase();
  return lower.endsWith("@cliniq.demo");
}

export async function provisionIsolatedDemoSession(params: {
  userId: string;
  authUserId: string;
  role: string;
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

export async function resetIsolatedDemoSession(params: {
  userId: string;
  authUserId: string;
  role: string;
  currentCookieValue?: string;
}) {
  if (params.currentCookieValue && process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    const parsed = parseAndVerifyDemoCookie(params.currentCookieValue);
    if (parsed) {
      const admin = getSupabaseAdminClient();
      const { data: row } = await admin
        .from("demo_sessions")
        .select("id,owner_user_id")
        .eq("id", parsed.sessionId)
        .maybeSingle();
      if (row && row.owner_user_id === params.userId) {
        await admin.rpc("cleanup_demo_session", { p_session_id: parsed.sessionId, p_force: true });
      }
    }
  }
  return provisionIsolatedDemoSession({
    userId: params.userId,
    authUserId: params.authUserId,
    role: params.role,
  });
}
