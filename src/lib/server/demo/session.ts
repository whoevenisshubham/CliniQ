import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdminClient } from "@/lib/supabase-server";
import { HttpError } from "@/lib/server/http";

export const DEMO_COOKIE_NAME = "cliniq_demo_sid";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STORAGE_OBJECT_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
    return typeof payload.session_id === "string" && UUID_RE.test(payload.session_id) ? payload.session_id : null;
  } catch {
    return null;
  }
}

/**
 * Resolves the verified Supabase Auth session_id exclusively via SDK getClaims() (server/JWKS-verified JWT).
 * Never downgrades to unverified payload decoding and never trusts client headers or bodies.
 */
export async function getVerifiedAuthSessionId(
  client: SupabaseClient,
  expectedAuthUserId?: string,
  jwt?: string | null
): Promise<string | null> {
  if (typeof client.auth?.getClaims !== "function") {
    return null;
  }
  try {
    const { data, error } = await client.auth.getClaims(jwt ?? undefined);
    const claims = data?.claims;
    if (error || !claims) {
      return null;
    }
    if (expectedAuthUserId && claims.sub !== expectedAuthUserId) {
      return null;
    }
    const sid = claims.session_id;
    return typeof sid === "string" && UUID_RE.test(sid) ? sid : null;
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
  if (!UUID_RE.test(sessionId) || !token || token.length < 16 || !sig) return null;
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
  authSessionId: string | null | undefined;
}): Promise<{
  sessionId: string;
  workspaceId: string;
  patientId?: string | null;
  cookieValue: string;
  expiresAt: string;
  idleExpiresAt: string;
} | null> {
  if (!params.authSessionId || !UUID_RE.test(params.authSessionId)) {
    return null;
  }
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
    p_auth_session_id: params.authSessionId,
  });

  if (error || !data || typeof data !== "object") {
    return null;
  }
  const res = data as {
    sessionId?: string;
    workspaceId?: string;
    patientId?: string | null;
    expiresAt?: string;
    idleExpiresAt?: string;
  };
  if (!res.sessionId || !res.workspaceId) return null;

  return {
    sessionId: res.sessionId,
    workspaceId: res.workspaceId,
    patientId: res.patientId ?? null,
    cookieValue: signDemoCookie(res.sessionId, rawToken),
    expiresAt: res.expiresAt ?? new Date(Date.now() + 120 * 60_000).toISOString(),
    idleExpiresAt: res.idleExpiresAt ?? new Date(Date.now() + 30 * 60_000).toISOString(),
  };
}

export async function validateAndTouchDemoSession(params: {
  userId: string;
  cookieValue: string;
  authSessionId: string | null | undefined;
}): Promise<
  | {
      valid: true;
      sessionId: string;
      workspaceId: string;
      patientId: string | null;
      expiresAt: string;
      idleExpiresAt: string;
    }
  | { valid: false; reason: string }
> {
  if (!params.authSessionId || !UUID_RE.test(params.authSessionId)) {
    return { valid: false, reason: "AUTH_SESSION_REQUIRED" };
  }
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
    p_auth_session_id: params.authSessionId,
  });
  if (error || !data || typeof data !== "object") {
    return { valid: false, reason: "DEMO_SESSION_UNAVAILABLE" };
  }
  const res = data as {
    valid?: boolean;
    sessionId?: string;
    workspaceId?: string;
    patientId?: string | null;
    expiresAt?: string;
    idleExpiresAt?: string;
    reason?: string;
  };
  if (!res.valid || !res.sessionId || !res.workspaceId) {
    return { valid: false, reason: res.reason ?? "DEMO_SESSION_EXPIRED" };
  }
  return {
    valid: true,
    sessionId: res.sessionId,
    workspaceId: res.workspaceId,
    patientId: res.patientId ?? null,
    expiresAt: res.expiresAt ?? "",
    idleExpiresAt: res.idleExpiresAt ?? "",
  };
}

export async function retireIsolatedDemoSession(params: {
  userId: string;
  cookieValue: string | undefined;
  authSessionId: string | null | undefined;
}): Promise<{ retired: boolean; reason?: string }> {
  if (!params.authSessionId || !UUID_RE.test(params.authSessionId)) {
    return { retired: false, reason: "AUTH_SESSION_REQUIRED" };
  }
  if (!params.cookieValue) {
    return { retired: false, reason: "MISSING_DEMO_COOKIE" };
  }
  const parsed = parseAndVerifyDemoCookie(params.cookieValue);
  if (!parsed) {
    return { retired: false, reason: "INVALID_DEMO_COOKIE" };
  }
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { retired: false, reason: "DEMO_SERVICE_UNAVAILABLE" };
  }
  const admin = getSupabaseAdminClient();
  const { data, error } = await admin.rpc("retire_demo_session", {
    p_session_id: parsed.sessionId,
    p_owner_user_id: params.userId,
    p_token_hash: parsed.tokenHash,
    p_auth_session_id: params.authSessionId,
  });
  if (error || !data || typeof data !== "object") {
    return { retired: false, reason: "RETIRE_RPC_FAILED" };
  }
  const res = data as { retired?: boolean; reason?: string };
  return { retired: Boolean(res.retired), reason: res.reason };
}

export async function resetIsolatedDemoSession(params: {
  userId: string;
  authUserId: string;
  authSessionId: string | null | undefined;
  currentCookieValue: string | undefined;
}): Promise<
  | {
      status: "ok";
      session: {
        sessionId: string;
        workspaceId: string;
        patientId: string | null;
        cookieValue: string;
        expiresAt: string;
        idleExpiresAt: string;
      };
    }
  | { status: "conflict"; reason: string }
  | { status: "unauthorized"; reason: string }
  | { status: "error" }
> {
  if (!params.authSessionId || !UUID_RE.test(params.authSessionId)) {
    return { status: "unauthorized", reason: "AUTH_SESSION_REQUIRED" };
  }
  const parsed = parseAndVerifyDemoCookie(params.currentCookieValue);
  if (!parsed) {
    return { status: "unauthorized", reason: "INVALID_DEMO_COOKIE" };
  }
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { status: "error" };
  }

  const admin = getSupabaseAdminClient();
  const rawToken = randomBytes(24).toString("base64url");
  const newTokenHash = hashDemoToken(rawToken);

  const { data, error } = await admin.rpc("rotate_demo_session", {
    p_current_session_id: parsed.sessionId,
    p_owner_user_id: params.userId,
    p_owner_auth_user_id: params.authUserId,
    p_token_hash: parsed.tokenHash,
    p_auth_session_id: params.authSessionId,
    p_new_token_hash: newTokenHash,
    p_ttl_minutes: 120,
    p_idle_minutes: 30,
  });

  if (error || !data || typeof data !== "object") {
    return { status: "error" };
  }

  const res = data as {
    rotated?: boolean;
    conflict?: boolean;
    reason?: string;
    sessionId?: string;
    workspaceId?: string;
    patientId?: string | null;
    expiresAt?: string;
    idleExpiresAt?: string;
  };

  if (res.conflict) {
    return { status: "conflict", reason: res.reason ?? "ACTIVE_WORK" };
  }
  if (!res.rotated) {
    if (res.reason && ["AUTH_SESSION_REQUIRED", "AUTH_SESSION_INVALID", "OWNERSHIP_MISMATCH", "SESSION_EXPIRED", "NOT_FOUND"].includes(res.reason)) {
      return { status: "unauthorized", reason: res.reason };
    }
    return { status: "error" };
  }
  if (!res.sessionId || !res.workspaceId) {
    return { status: "error" };
  }

  return {
    status: "ok",
    session: {
      sessionId: res.sessionId,
      workspaceId: res.workspaceId,
      patientId: res.patientId ?? null,
      cookieValue: signDemoCookie(res.sessionId, rawToken),
      expiresAt: res.expiresAt ?? new Date(Date.now() + 120 * 60_000).toISOString(),
      idleExpiresAt: res.idleExpiresAt ?? new Date(Date.now() + 30 * 60_000).toISOString(),
    },
  };
}

function isStorageObjectAbsent(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { status?: unknown; statusCode?: unknown; message?: unknown; error?: unknown };
  const status = Number(e.statusCode ?? e.status ?? NaN);
  if (status === 404) return true;
  const text = `${String(e.message ?? "")} ${String(e.error ?? "")}`.toLowerCase();
  return /not[ _-]?found|no[ _-]?such[ _-]?key|404/.test(text);
}

type TimedStorageOutcome =
  | { kind: "resolved"; error: unknown }
  | { kind: "rejected"; error: unknown }
  | { kind: "timeout" };

async function awaitStorageRemoveBounded(
  removePromise: Promise<{ data?: unknown; error: unknown }>,
  timeoutMs: number
): Promise<TimedStorageOutcome> {
  // Attach catch so an uncancelled in-flight HTTP promise never causes an unhandled rejection after timeout.
  const settledPromise: Promise<TimedStorageOutcome> = removePromise.then(
    (res) => ({ kind: "resolved", error: res?.error ?? null }),
    (err) => ({ kind: "rejected", error: err })
  );

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      settledPromise,
      new Promise<TimedStorageOutcome>((resolve) => {
        timer = setTimeout(() => resolve({ kind: "timeout" }), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function drainDemoStorageCleanupQueue(
  workerId = "demo-cleanup-worker",
  limit = 5,
  storageTimeoutMs = 4_000
): Promise<{ processed: number; deleted: number; failed: number; ambiguous: number }> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { processed: 0, deleted: 0, failed: 0, ambiguous: 0 };
  }
  const admin = getSupabaseAdminClient();
  const { data: claimed, error: claimErr } = await admin.rpc("claim_demo_storage_cleanup", {
    p_worker_id: workerId,
    p_limit: Math.max(1, Math.min(limit, 25)),
  });

  if (claimErr || !Array.isArray(claimed) || claimed.length === 0) {
    return { processed: 0, deleted: 0, failed: 0, ambiguous: 0 };
  }

  let deleted = 0;
  let failed = 0;
  let ambiguous = 0;
  const rows = claimed as Array<{ id: string; claim_token: string; bucket_id: string; object_key: string }>;

  const processRow = async (row: { id: string; claim_token: string; bucket_id: string; object_key: string }) => {
    const acknowledge = async (outcome: "deleted" | "failed", errorCode: string | null) => {
      try {
        const { data: ackData, error: ackErr } = await admin.rpc("complete_demo_storage_cleanup", {
          p_id: row.id,
          p_claim_token: row.claim_token,
          p_outcome: outcome,
          p_error_code: errorCode,
        });
        const updated =
          !ackErr &&
          ackData &&
          typeof ackData === "object" &&
          (ackData as { updated?: boolean }).updated === true;
        if (!updated) {
          ambiguous += 1;
          return;
        }
        if (outcome === "deleted") deleted += 1;
        else failed += 1;
      } catch {
        ambiguous += 1;
      }
    };

    if (row.bucket_id !== "clinical-documents" || !STORAGE_OBJECT_RE.test(row.object_key)) {
      await acknowledge("failed", "INVALID_STORAGE_TARGET");
      return;
    }

    let removeCall: Promise<{ data?: unknown; error: unknown }>;
    try {
      removeCall = admin.storage.from(row.bucket_id).remove([row.object_key]);
    } catch {
      await acknowledge("failed", "STORAGE_REMOVE_EXCEPTION");
      return;
    }

    const result = await awaitStorageRemoveBounded(removeCall, storageTimeoutMs);

    if (result.kind === "timeout") {
      // Client-side timeout does NOT cancel the remote request and proves neither deletion nor failure.
      // Leave the row leased ('pending') without calling complete_demo_storage_cleanup; a post-lease reclaim handles idempotent retry safely.
      ambiguous += 1;
      return;
    }

    if (result.kind === "rejected") {
      await acknowledge("failed", "STORAGE_REMOVE_EXCEPTION");
      return;
    }

    if (!result.error || isStorageObjectAbsent(result.error)) {
      await acknowledge("deleted", null);
      return;
    }

    await acknowledge("failed", "STORAGE_REMOVE_ERROR");
  };

  // Bounded concurrency (2) keeps cleanup fast without overwhelming Storage or risking lease expiry.
  const CONCURRENCY = 2;
  for (let i = 0; i < rows.length; i += CONCURRENCY) {
    await Promise.all(rows.slice(i, i + CONCURRENCY).map(processRow));
  }

  return { processed: rows.length, deleted, failed, ambiguous };
}
