import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { createHmac, randomBytes, randomUUID } from "node:crypto";

export const ALLOWED_PREVIEW_REF = "vjlbulywfkixfdsibqgc";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function loadEnvLocal() {
  const envPath = path.join(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    const v = t.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[k]) process.env[k] = v;
  }
}

export function extractSupabaseRef(url) {
  const m = String(url ?? "").match(/^https:\/\/([a-z0-9-]+)\.supabase\.co\/?$/i);
  return m ? m[1] : null;
}

export function scrubSecrets(value) {
  if (typeof value !== "string") return "";
  return value
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.?[A-Za-z0-9_-]*/g, "[REDACTED_JWT]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/sb_(?:secret|publishable)_[A-Za-z0-9_-]+/gi, "[REDACTED_KEY]")
    .slice(0, 400);
}

export function sanitizeRealtimeError(err) {
  if (!err) return null;
  if (typeof err === "string") {
    return { name: "Error", message: scrubSecrets(err), code: null, cause: null };
  }
  const obj = err;
  const code =
    typeof obj.code === "string" || typeof obj.code === "number"
      ? String(obj.code)
      : typeof obj.status === "number"
        ? String(obj.status)
        : null;
  const cause =
    obj.cause && typeof obj.cause === "object"
      ? scrubSecrets(String(obj.cause.message ?? obj.cause.code ?? ""))
      : typeof obj.cause === "string"
        ? scrubSecrets(obj.cause)
        : null;
  return {
    name: typeof obj.name === "string" ? obj.name : "Error",
    message: scrubSecrets(typeof obj.message === "string" ? obj.message : String(err)),
    code,
    cause: cause || null,
  };
}

// Explicit SDK/Supabase Realtime authorization denial phrases (never match generic "policy", "error", or 5xx/timeouts)
const EXPLICIT_AUTH_CODES = new Set([
  "401",
  "403",
  "42501",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "ACCESS_DENIED",
  "INSUFFICIENT_PRIVILEGE",
]);
const EXPLICIT_AUTH_PHRASE_RE =
  /\b(you do not have permissions|insufficient_privilege|access denied|access refused|topic denied|channel unauthorized|unauthorized private|unauthorized rls|private channels only|rls policy denied|rls policy violation|violates row-level security policy|new row violates row-level security|permission denied for|not authorized to subscribe|auth(?:orization)? denied|401 unauthorized|403 forbidden)\b/i;
const SERVER_OR_INTERNAL_FAULT_RE =
  /internal server error|unexpected server error|policy evaluation timed out|database timeout|service unavailable|bad gateway|gateway timeout|\b50[0234]\b/i;
const NETWORK_ERR_RE =
  /econnrefused|econnreset|etimedout|enotfound|ehostunreach|network|websocket|socket|fetch failed|dns|connection closed/i;

/**
 * @param {{ status?: string; err?: unknown; timedOut?: boolean; durationMs?: number }} input
 */
export function classifyRealtimeSubscribeResult({ status, err = null, timedOut = false, durationMs = 0 }) {
  const sanitizedError = sanitizeRealtimeError(err);

  if (!timedOut && status === "SUBSCRIBED") {
    return {
      status,
      outcome: "SUBSCRIBED",
      isAuthDenied: false,
      timedOut: false,
      durationMs,
      error: sanitizedError,
    };
  }

  if (timedOut || status === "TIMED_OUT") {
    return {
      status: status ?? "TIMED_OUT",
      outcome: "TIMED_OUT",
      isAuthDenied: false,
      timedOut: true,
      durationMs,
      error: sanitizedError,
    };
  }

  if (status === "CLOSED") {
    return {
      status,
      outcome: "CLOSED",
      isAuthDenied: false,
      timedOut: false,
      durationMs,
      error: sanitizedError,
    };
  }

  if (status === "CHANNEL_ERROR") {
    const combined = [sanitizedError?.message ?? "", sanitizedError?.cause ?? ""].join(" ");
    const code = sanitizedError?.code ? sanitizedError.code.toUpperCase() : "";

    // Transport / socket / DNS errors never count as authorization denial.
    if (NETWORK_ERR_RE.test(combined)) {
      return {
        status,
        outcome: "NETWORK_ERROR",
        isAuthDenied: false,
        timedOut: false,
        durationMs,
        error: sanitizedError,
      };
    }

    // Internal/server faults (including policy evaluation timeouts or 5xx) are INCONCLUSIVE, never EXPLICIT_AUTH_DENIED.
    if (SERVER_OR_INTERNAL_FAULT_RE.test(combined) || /^50\d$/.test(code)) {
      return {
        status,
        outcome: "INCONCLUSIVE",
        isAuthDenied: false,
        timedOut: false,
        durationMs,
        error: sanitizedError,
      };
    }

    if (EXPLICIT_AUTH_CODES.has(code) || EXPLICIT_AUTH_PHRASE_RE.test(combined)) {
      return {
        status,
        outcome: "EXPLICIT_AUTH_DENIED",
        isAuthDenied: true,
        timedOut: false,
        durationMs,
        error: sanitizedError,
      };
    }

    // Generic CHANNEL_ERROR without positive authorization evidence is NEVER proof of security denial.
    return {
      status,
      outcome: "INCONCLUSIVE",
      isAuthDenied: false,
      timedOut: false,
      durationMs,
      error: sanitizedError,
    };
  }

  return {
    status: status ?? "UNKNOWN",
    outcome: "INCONCLUSIVE",
    isAuthDenied: false,
    timedOut: false,
    durationMs,
    error: sanitizedError,
  };
}

export function subscribeWithResult(channel, timeoutMs = 8000) {
  const startedAt = Date.now();
  return new Promise((resolve) => {
    let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(classifyRealtimeSubscribeResult({ ...payload, durationMs: Date.now() - startedAt }));
    };

    const timer = setTimeout(() => {
      finish({ status: "TIMED_OUT", err: new Error(`Subscribe deadline exceeded (${timeoutMs}ms)`), timedOut: true });
    }, timeoutMs);

    try {
      channel.subscribe((status, err) => {
        if (
          status === "SUBSCRIBED" ||
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          finish({ status, err: err ?? null, timedOut: status === "TIMED_OUT" });
        }
      });
    } catch (err) {
      finish({ status: "CHANNEL_ERROR", err, timedOut: false });
    }
  });
}

export function validateRealtimeAcceptanceConfig(env, isLive) {
  const ref = extractSupabaseRef(env.NEXT_PUBLIC_SUPABASE_URL);
  const matchesAllowlist = ref === ALLOWED_PREVIEW_REF;
  const hasUrl = Boolean(env.NEXT_PUBLIC_SUPABASE_URL);
  const hasAnon = Boolean(env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  const hasService = Boolean(env.SUPABASE_SERVICE_ROLE_KEY);
  const hasDemoSecret = (env.DEMO_SESSION_SECRET ?? "").trim().length >= 32;

  if (!isLive) {
    return {
      ok: true,
      mode: "dry-run",
      allowlistedPreviewRef: ALLOWED_PREVIEW_REF,
      configuredRef: ref,
      matchesAllowlist,
      requiredEnv: { hasUrl, hasAnon, hasService, hasDemoSecret },
      liveFlagsRequired: [
        "ENABLE_REMOTE_REALTIME_ACCEPTANCE=true",
        "CONFIRM_REMOTE_SYNTHETIC_MUTATION=true",
      ],
      externalRealtimeCalls: 0,
    };
  }

  if (env.ENABLE_REMOTE_REALTIME_ACCEPTANCE !== "true") {
    return {
      ok: false,
      code: "MISSING_OPT_IN_FLAG",
      message: "Refusing --live Realtime acceptance without ENABLE_REMOTE_REALTIME_ACCEPTANCE=true.",
    };
  }
  if (env.CONFIRM_REMOTE_SYNTHETIC_MUTATION !== "true") {
    return {
      ok: false,
      code: "MISSING_MUTATION_CONFIRMATION",
      message:
        "Refusing --live Realtime acceptance without CONFIRM_REMOTE_SYNTHETIC_MUTATION=true (temporary synthetic sessions/users are created and retired cleanly).",
    };
  }
  if (!matchesAllowlist) {
    return {
      ok: false,
      code: "NON_ALLOWLISTED_PROJECT_REF",
      message: `Refusing --live Realtime acceptance against non-preview ref: ${ref ?? "unknown"}`,
    };
  }
  if (!hasUrl || !hasAnon || !hasService || !hasDemoSecret) {
    return {
      ok: false,
      code: "MISSING_REQUIRED_ENV",
      message:
        "Refusing --live Realtime acceptance: NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, and DEMO_SESSION_SECRET (>=32 chars) are required.",
    };
  }

  return { ok: true, mode: "live", ref };
}

function hashDemoToken(rawToken, demoSecret) {
  return createHmac("sha256", demoSecret).update(rawToken).digest("hex");
}

function decodeAuthSessionId(accessToken) {
  if (typeof accessToken !== "string") return null;
  const parts = accessToken.split(".");
  if (parts.length < 2) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return typeof claims.session_id === "string" && claims.session_id.length > 0
      ? claims.session_id
      : null;
  } catch {
    return null;
  }
}

export async function runLiveRealtimeAcceptance(env, deps = {}) {
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  const demoSecret = (env.DEMO_SESSION_SECRET ?? "").trim();
  const skipPublicProbe = Boolean(deps.skipPublicProbe);

  const clientFactory =
    deps.createSupabaseClient ??
    ((k, opts) => createClient(url, k, opts ?? { auth: { persistSession: false, autoRefreshToken: false } }));

  const admin = clientFactory(serviceKey);
  const runId = deps.runId ?? randomUUID().slice(0, 8);

  const tracked = {
    channels: [],
    actors: [],
    appUsers: [],
    authUsers: [],
  };

  const stepResults = {
    rpcContract: { status: "NOT_RUN" },
    authorizedSubscription: { status: "NOT_RUN" },
    authorizedMessageReceipt: { status: "NOT_RUN" },
    crossWorkspaceDenial: { status: "NOT_RUN" },
    retiredSessionDenial: { status: "NOT_RUN" },
    publicChannelProbe: { status: skipPublicProbe ? "SKIPPED" : "NOT_RUN" },
  };

  const assertionFailures = [];
  let assertionsPassed = 0;

  // Verify required schema before provisioning any synthetic actors.
  const { error: schemaAuditErr } = await admin
    .from("demo_cleanup_operator_audit")
    .select("id")
    .limit(1);
  if (schemaAuditErr) {
    throw new Error(
      `BLOCKED_SCHEMA_NOT_APPLIED: demo_cleanup_operator_audit unavailable (${schemaAuditErr.code ?? "error"}).`
    );
  }

  let testError = null;
  const cleanupErrors = [];
  const expectedRetainedRecords = [];
  const unexpectedResidualRecords = [];

  try {
    for (const label of ["a", "b"]) {
      const email = `realtime-acc-${runId}-${label}@cliniq.invalid`;
      let ephemeralPassword = `SynRt!${randomBytes(16).toString("hex")}`;

      const { data: createdAuth, error: authErr } = await admin.auth.admin.createUser({
        email,
        password: ephemeralPassword,
        email_confirm: true,
      });
      if (authErr || !createdAuth?.user?.id) {
        throw new Error(`AUTH_CREATE_FAILED: ${scrubSecrets(authErr?.message ?? "unknown")}`);
      }
      const authUserId = createdAuth.user.id;
      tracked.authUsers.push(authUserId);

      const appUserId = randomUUID();
      const { error: userErr } = await admin.from("users").insert({
        id: appUserId,
        auth_user_id: authUserId,
        email,
        name: `Synthetic Realtime ${label.toUpperCase()}`,
        role: "doctor",
        is_demo: true,
        is_active: true,
      });
      if (userErr) {
        throw new Error(`APP_USER_INSERT_FAILED: ${userErr.code ?? userErr.message}`);
      }
      tracked.appUsers.push({ appUserId, authUserId });

      const actorClient = clientFactory(anonKey);
      const { data: signInData, error: signInErr } = await actorClient.auth.signInWithPassword({
        email,
        password: ephemeralPassword,
      });
      ephemeralPassword = "";
      if (signInErr || !signInData?.session?.access_token) {
        throw new Error(`AUTH_SIGNIN_FAILED: ${scrubSecrets(signInErr?.message ?? "missing session")}`);
      }

      const authSessionId = decodeAuthSessionId(signInData.session.access_token);
      if (!authSessionId) {
        throw new Error("JWT_MISSING_SESSION_ID");
      }

      let rawToken = randomBytes(24).toString("hex");
      const tokenHash = hashDemoToken(rawToken, demoSecret);
      rawToken = "";

      const { data: provData, error: provErr } = await admin.rpc("provision_demo_session", {
        p_owner_user_id: appUserId,
        p_owner_auth_user_id: authUserId,
        p_role: "doctor",
        p_session_token_hash: tokenHash,
        p_ttl_minutes: 15,
        p_idle_minutes: 15,
        p_auth_session_id: authSessionId,
      });

      if (
        provErr ||
        !provData ||
        typeof provData !== "object" ||
        !UUID_RE.test(String(provData.sessionId ?? "")) ||
        !UUID_RE.test(String(provData.workspaceId ?? ""))
      ) {
        throw new Error(
          `PROVISION_FAILED: ${scrubSecrets(provErr?.message ?? provData?.reason ?? "invalid response")}`
        );
      }

      tracked.actors.push({
        label,
        appUserId,
        authUserId,
        workspaceId: provData.workspaceId,
        sessionId: provData.sessionId,
        authSessionId,
        tokenHash,
        role: "doctor",
        retired: false,
        client: actorClient,
      });
    }

    stepResults.rpcContract = { status: "PASS", provisionedActors: 2 };
    assertionsPassed += 1;

    const [actorA, actorB] = tracked.actors;
    const topicA = `clinic-queue:${actorA.workspaceId}`;

    // Register BOTH authorized and cross-workspace listeners BEFORE subscribing or publishing.
    let receivedByA = 0;
    let receivedByB = 0;
    let resolveEventA;
    let rejectEventA;
    const eventReceivedPromise = new Promise((resolve, reject) => {
      resolveEventA = resolve;
      rejectEventA = reject;
    });

    const chA = actorA.client
      .channel(topicA, { config: { private: true } })
      .on("broadcast", { event: "clinic_event" }, (msg) => {
        const p = msg?.payload ?? {};
        if (p.runId === runId && p.workspaceId === actorA.workspaceId) {
          receivedByA += 1;
          resolveEventA({ receivedAt: new Date().toISOString() });
        }
      });
    tracked.channels.push({ owner: "actorA", client: actorA.client, channel: chA, removed: false });

    const subA = await subscribeWithResult(chA, 8000);
    stepResults.authorizedSubscription = subA;
    if (subA.outcome !== "SUBSCRIBED") {
      assertionFailures.push(`AUTHORIZED_SUBSCRIBE_FAILED:${subA.outcome}`);
      throw new Error(`AUTHORIZED_SUBSCRIBE_FAILED: ${subA.outcome}`);
    }
    assertionsPassed += 1;

    // Cross-workspace negative check: Actor B MUST receive EXPLICIT_AUTH_DENIED, never timeout/generic error/SUBSCRIBED.
    const chCross = actorB.client
      .channel(topicA, { config: { private: true } })
      .on("broadcast", { event: "clinic_event" }, () => {
        receivedByB += 1;
      });
    tracked.channels.push({ owner: "actorB-cross", client: actorB.client, channel: chCross, removed: false });

    const subCross = await subscribeWithResult(chCross, 8000);
    if (subCross.outcome === "SUBSCRIBED") {
      stepResults.crossWorkspaceDenial = { ...subCross, rawStatus: subCross.status, status: "FAIL", reason: "CROSS_WORKSPACE_SUBSCRIBED" };
      assertionFailures.push("CROSS_WORKSPACE_SUBSCRIBED");
      throw new Error("CROSS_WORKSPACE_SUBSCRIBED: foreign actor subscribed to private workspace topic");
    }
    if (!subCross.isAuthDenied) {
      stepResults.crossWorkspaceDenial = { ...subCross, rawStatus: subCross.status, status: "INCONCLUSIVE" };
      assertionFailures.push(`CROSS_WORKSPACE_DENIAL_INCONCLUSIVE:${subCross.outcome}`);
      throw new Error(`CROSS_WORKSPACE_DENIAL_INCONCLUSIVE: ${subCross.outcome}`);
    }
    stepResults.crossWorkspaceDenial = { ...subCross, rawStatus: subCross.status, status: "PASS" };
    assertionsPassed += 1;

    // Publish event via server-side httpSend and wait via explicit event promise with bounded timeout.
    const pubChannel = admin.channel(topicA, { config: { private: true } });
    tracked.channels.push({ owner: "admin-pub", client: admin, channel: pubChannel, removed: false });

    const sendRes = await pubChannel.httpSend("clinic_event", {
      type: "queue.updated",
      runId,
      workspaceId: actorA.workspaceId,
      emittedAt: new Date().toISOString(),
    });
    if (!sendRes?.success) {
      throw new Error(`HTTP_SEND_FAILED: ${scrubSecrets(JSON.stringify(sendRes ?? {}))}`);
    }

    const receiptTimer = setTimeout(() => {
      rejectEventA(new Error("BROADCAST_RECEIPT_TIMEOUT_5000MS"));
    }, 5000);
    try {
      await eventReceivedPromise;
    } finally {
      clearTimeout(receiptTimer);
    }

    // Bounded observation window ensuring Actor B never receives cross-workspace broadcast.
    await new Promise((r) => setTimeout(r, 1200));
    if (receivedByA < 1) {
      assertionFailures.push("BROADCAST_NOT_RECEIVED_BY_AUTHORIZED_ACTOR");
      throw new Error("BROADCAST_NOT_RECEIVED_BY_AUTHORIZED_ACTOR");
    }
    if (receivedByB > 0) {
      assertionFailures.push("CROSS_WORKSPACE_BROADCAST_LEAKED");
      throw new Error("CROSS_WORKSPACE_BROADCAST_LEAKED");
    }
    stepResults.authorizedMessageReceipt = {
      status: "PASS",
      receivedByA,
      receivedByB,
    };
    assertionsPassed += 1;

    // Retire Actor A strictly using full M7.2 RPC contract and verify DB state BEFORE testing subscription denial.
    const { data: retireData, error: retireErr } = await admin.rpc("retire_demo_session", {
      p_session_id: actorA.sessionId,
      p_owner_user_id: actorA.appUserId,
      p_token_hash: actorA.tokenHash,
      p_auth_session_id: actorA.authSessionId,
    });
    if (retireErr || !retireData || typeof retireData !== "object" || retireData.retired !== true) {
      const reason = retireErr?.message ?? retireData?.reason ?? "UNKNOWN_RETIRE_FAILURE";
      stepResults.retiredSessionDenial = { status: "FAIL", reason: scrubSecrets(String(reason)) };
      assertionFailures.push(`RETIRE_SESSION_FAILED:${scrubSecrets(String(reason))}`);
      throw new Error(`RETIRE_SESSION_FAILED: ${scrubSecrets(String(reason))}`);
    }
    actorA.retired = true;

    const [{ data: sessRow, error: sessCheckErr }, { data: memRows, error: memCheckErr }, { data: careRows, error: careCheckErr }] =
      await Promise.all([
        admin.from("demo_sessions").select("status").eq("id", actorA.sessionId).single(),
        admin.from("workspace_memberships").select("status").eq("workspace_id", actorA.workspaceId).eq("status", "active"),
        admin.from("care_relationships").select("id").eq("workspace_id", actorA.workspaceId).is("revoked_at", null),
      ]);

    if (
      sessCheckErr ||
      memCheckErr ||
      careCheckErr ||
      sessRow?.status !== "retired" ||
      (memRows?.length ?? 0) > 0 ||
      (careRows?.length ?? 0) > 0
    ) {
      stepResults.retiredSessionDenial = { status: "FAIL", reason: "RETIRE_DB_STATE_NOT_REVOKED" };
      assertionFailures.push("RETIRE_DB_STATE_NOT_REVOKED");
      throw new Error("RETIRE_DB_STATE_NOT_REVOKED");
    }

    // Reuse Actor A's preserved Auth client/JWT on a new channel; require EXPLICIT_AUTH_DENIED.
    const chRetired = actorA.client.channel(topicA, { config: { private: true } });
    tracked.channels.push({ owner: "actorA-retired", client: actorA.client, channel: chRetired, removed: false });

    const subRetired = await subscribeWithResult(chRetired, 8000);
    if (subRetired.outcome === "SUBSCRIBED") {
      stepResults.retiredSessionDenial = { ...subRetired, rawStatus: subRetired.status, status: "FAIL", reason: "RETIRED_SESSION_SUBSCRIBED" };
      assertionFailures.push("RETIRED_SESSION_SUBSCRIBED");
      throw new Error("RETIRED_SESSION_SUBSCRIBED");
    }
    if (!subRetired.isAuthDenied) {
      stepResults.retiredSessionDenial = { ...subRetired, rawStatus: subRetired.status, status: "INCONCLUSIVE" };
      assertionFailures.push(`RETIRED_SESSION_DENIAL_INCONCLUSIVE:${subRetired.outcome}`);
      throw new Error(`RETIRED_SESSION_DENIAL_INCONCLUSIVE: ${subRetired.outcome}`);
    }
    stepResults.retiredSessionDenial = { ...subRetired, rawStatus: subRetired.status, status: "PASS" };
    assertionsPassed += 1;

    // Optional public-channel setting check (ensures hosted Realtime disabled anonymous public joins).
    if (!skipPublicProbe) {
      const publicClient = clientFactory(anonKey);
      const chPublic = publicClient.channel(`public-probe-${runId}`, { config: { private: false } });
      tracked.channels.push({ owner: "anon-public-probe", client: publicClient, channel: chPublic, removed: false });
      const pubRes = await subscribeWithResult(chPublic, 6000);
      if (pubRes.outcome === "SUBSCRIBED") {
        stepResults.publicChannelProbe = { ...pubRes, rawStatus: pubRes.status, status: "FAIL", reason: "PUBLIC_CHANNELS_ENABLED" };
        assertionFailures.push("PUBLIC_CHANNELS_ENABLED");
        throw new Error("PUBLIC_CHANNELS_ENABLED: anonymous public Realtime channel join succeeded");
      }
      if (!pubRes.isAuthDenied) {
        stepResults.publicChannelProbe = { ...pubRes, rawStatus: pubRes.status, status: "INCONCLUSIVE" };
        assertionFailures.push(`PUBLIC_CHANNEL_PROBE_INCONCLUSIVE:${pubRes.outcome}`);
        throw new Error(`PUBLIC_CHANNEL_PROBE_INCONCLUSIVE: ${pubRes.outcome}`);
      }
      stepResults.publicChannelProbe = { ...pubRes, rawStatus: pubRes.status, status: "PASS" };
      assertionsPassed += 1;
    }
  } catch (err) {
    testError = err instanceof Error ? err.message : scrubSecrets(String(err));
  } finally {
    const runCleanupStep = async (label, op) => {
      try {
        await op();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err ?? "unknown");
        cleanupErrors.push(`${label}:${scrubSecrets(msg)}`);
      }
    };

    // 1. Remove every tracked Realtime channel. @supabase/supabase-js removeChannel() resolves strictly to 'ok' | 'timed out' | 'error'.
    for (const entry of tracked.channels) {
      await runCleanupStep(`CHANNEL_REMOVE_EXCEPTION(${entry.owner})`, async () => {
        const res = await entry.client.removeChannel(entry.channel);
        if (res === "ok") {
          entry.removed = true;
        } else if (res === "error" || res === "timed out") {
          cleanupErrors.push(`CHANNEL_REMOVE_${res.toUpperCase().replace(/\s+/g, "_")}(${entry.owner})`);
        } else {
          cleanupErrors.push(`CHANNEL_REMOVE_UNEXPECTED(${entry.owner}):${scrubSecrets(String(res))}`);
        }
      });
    }

    // 2. Retire and run lifecycle cleanup for every tracked demo session (even partially provisioned ones).
    for (const actor of tracked.actors) {
      await runCleanupStep(`SESSION_LIFECYCLE_EXCEPTION(${actor.label})`, async () => {
        if (!actor.retired) {
          const { data: rData, error: rErr } = await admin.rpc("retire_demo_session", {
            p_session_id: actor.sessionId,
            p_owner_user_id: actor.appUserId,
            p_token_hash: actor.tokenHash,
            p_auth_session_id: actor.authSessionId,
          });
          if (rErr || !rData?.retired) {
            cleanupErrors.push(
              `RETIRE_CLEANUP_FAILED(${actor.label}):${scrubSecrets(rErr?.message ?? rData?.reason ?? "unknown")}`
            );
            return;
          }
          actor.retired = true;
        }

        const { data: cData, error: cErr } = await admin.rpc("cleanup_demo_session", {
          p_session_id: actor.sessionId,
        });
        if (cErr || !cData?.cleaned) {
          cleanupErrors.push(
            `SESSION_CLEANUP_FAILED(${actor.label}):${scrubSecrets(cErr?.message ?? cData?.reason ?? cData?.status ?? "not_cleaned")}`
          );
        } else {
          expectedRetainedRecords.push({
            type: "demo_session",
            id: actor.sessionId,
            workspaceId: actor.workspaceId,
            status: "cleaned",
            runId,
          });
        }
      });
    }

    // 3. Unlink temporary synthetic users from Auth (FK is ON DELETE RESTRICT), verify read-back, and remove Auth identities.
    for (const u of tracked.appUsers) {
      await runCleanupStep(`USER_UNLINK_EXCEPTION(${u.appUserId})`, async () => {
        const { error: unlinkErr } = await admin
          .from("users")
          .update({ auth_user_id: null, is_active: false })
          .eq("id", u.appUserId);
        if (unlinkErr) {
          cleanupErrors.push(`USER_UNLINK_FAILED(${u.appUserId}):${scrubSecrets(unlinkErr.message ?? unlinkErr.code)}`);
          return;
        }
        const { data: readBack, error: readBackErr } = await admin
          .from("users")
          .select("id,auth_user_id,is_active")
          .eq("id", u.appUserId)
          .single();
        if (readBackErr) {
          cleanupErrors.push(
            `USER_UNLINK_READBACK_FAILED(${u.appUserId}):${scrubSecrets(readBackErr.message ?? readBackErr.code)}`
          );
        } else if (!readBack || readBack.auth_user_id !== null || readBack.is_active !== false) {
          unexpectedResidualRecords.push({ type: "linked_app_user", id: u.appUserId });
          cleanupErrors.push(`USER_UNLINK_MISMATCH(${u.appUserId})`);
        }
      });
    }

    for (const authUserId of tracked.authUsers) {
      await runCleanupStep(`AUTH_DELETE_EXCEPTION(${authUserId})`, async () => {
        const { error: delErr } = await admin.auth.admin.deleteUser(authUserId);
        if (delErr) {
          cleanupErrors.push(`AUTH_DELETE_FAILED(${authUserId}):${scrubSecrets(delErr.message ?? "unknown")}`);
        }
      });
    }

    // 4. Verify post-cleanup DB & channel invariants independently.
    const sessionIds = tracked.actors.map((a) => a.sessionId);
    const workspaceIds = tracked.actors.map((a) => a.workspaceId);

    if (sessionIds.length > 0) {
      await runCleanupStep("VERIFY_SESSIONS_EXCEPTION", async () => {
        const { data: activeSess, error: q1 } = await admin
          .from("demo_sessions")
          .select("id,status")
          .in("id", sessionIds)
          .eq("status", "active");
        if (q1) cleanupErrors.push(`VERIFY_SESSIONS_FAILED:${scrubSecrets(q1.message)}`);
        else if ((activeSess ?? []).length > 0) {
          unexpectedResidualRecords.push(...activeSess.map((r) => ({ type: "active_demo_session", id: r.id })));
          cleanupErrors.push(`RESIDUAL_ACTIVE_SESSIONS:${activeSess.length}`);
        }
      });

      await runCleanupStep("VERIFY_STORAGE_QUEUE_EXCEPTION", async () => {
        const { data: pendingStorage, error: q4 } = await admin
          .from("demo_storage_cleanup_queue")
          .select("id,status")
          .in("session_id", sessionIds)
          .in("status", ["pending", "failed"]);
        if (q4) cleanupErrors.push(`VERIFY_STORAGE_QUEUE_FAILED:${scrubSecrets(q4.message)}`);
        else if ((pendingStorage ?? []).length > 0) {
          unexpectedResidualRecords.push(...pendingStorage.map((r) => ({ type: "storage_cleanup_item", id: r.id })));
          cleanupErrors.push(`UNEXPECTED_STORAGE_QUEUE_ITEMS:${pendingStorage.length}`);
        }
      });
    }

    if (workspaceIds.length > 0) {
      await runCleanupStep("VERIFY_MEMBERSHIPS_EXCEPTION", async () => {
        const { data: activeMem, error: q2 } = await admin
          .from("workspace_memberships")
          .select("workspace_id,user_id")
          .in("workspace_id", workspaceIds)
          .eq("status", "active");
        if (q2) cleanupErrors.push(`VERIFY_MEMBERSHIPS_FAILED:${scrubSecrets(q2.message)}`);
        else if ((activeMem ?? []).length > 0) {
          unexpectedResidualRecords.push(...activeMem.map((r) => ({ type: "active_membership", id: r.workspace_id })));
          cleanupErrors.push(`RESIDUAL_ACTIVE_MEMBERSHIPS:${activeMem.length}`);
        }
      });

      await runCleanupStep("VERIFY_CARE_EXCEPTION", async () => {
        const { data: activeCare, error: q3 } = await admin
          .from("care_relationships")
          .select("id")
          .in("workspace_id", workspaceIds)
          .is("revoked_at", null);
        if (q3) cleanupErrors.push(`VERIFY_CARE_FAILED:${scrubSecrets(q3.message)}`);
        else if ((activeCare ?? []).length > 0) {
          unexpectedResidualRecords.push(...activeCare.map((r) => ({ type: "active_care", id: r.id })));
          cleanupErrors.push(`RESIDUAL_ACTIVE_CARE:${activeCare.length}`);
        }
      });
    }

    for (const authUserId of tracked.authUsers) {
      await runCleanupStep(`VERIFY_AUTH_USER_EXCEPTION(${authUserId})`, async () => {
        if (typeof admin.auth.admin.getUserById !== "function") {
          cleanupErrors.push(`VERIFY_AUTH_USER_UNAVAILABLE(${authUserId})`);
          return;
        }
        const { data: checkUser, error: guErr } = await admin.auth.admin.getUserById(authUserId);
        if (!guErr && checkUser?.user) {
          unexpectedResidualRecords.push({ type: "auth_user", id: authUserId });
          cleanupErrors.push(`RESIDUAL_AUTH_USER:${authUserId}`);
          return;
        }
        if (guErr) {
          const isExplicitNotFound =
            guErr.status === 404 ||
            guErr.code === "user_not_found" ||
            (typeof guErr.status === "number" && guErr.status === 404);
          if (!isExplicitNotFound) {
            cleanupErrors.push(
              `VERIFY_AUTH_USER_INCONCLUSIVE(${authUserId}):status=${guErr.status ?? "unknown"}:${scrubSecrets(guErr.message ?? guErr.code ?? "unknown")}`
            );
          }
        }
      });
    }

    const unremovedChannels = tracked.channels.filter((c) => !c.removed).length;
    if (unremovedChannels > 0) {
      cleanupErrors.push(`UNREMOVED_CHANNELS:${unremovedChannels}`);
    }
  }

  const cleanupPassed = cleanupErrors.length === 0 && unexpectedResidualRecords.length === 0;
  const assertionsOk = !testError && assertionFailures.length === 0;

  return {
    mode: "live",
    runId,
    targetRef: ALLOWED_PREVIEW_REF,
    ok: assertionsOk && cleanupPassed,
    assertions: {
      ok: assertionsOk,
      passed: assertionsPassed,
      failures: assertionFailures,
      error: testError,
      steps: stepResults,
    },
    cleanup: {
      ok: cleanupPassed,
      errors: cleanupErrors,
      expectedRetainedRecords,
      unexpectedResidualRecords,
    },
  };
}

async function main() {
  loadEnvLocal();
  const isLive = process.argv.includes("--live");
  const check = validateRealtimeAcceptanceConfig(process.env, isLive);
  if (!check.ok) {
    console.error(check.message);
    process.exit(1);
  }
  if (!isLive) {
    console.log(JSON.stringify(check, null, 2));
    return;
  }

  const skipPublicProbe = process.argv.includes("--skip-public-probe");
  const report = await runLiveRealtimeAcceptance(process.env, { skipPublicProbe });
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) {
    process.exit(1);
  }
}

if (
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith("realtime-acceptance.mjs")
) {
  main().catch((err) => {
    console.error(scrubSecrets(err instanceof Error ? err.message : String(err)));
    process.exit(1);
  });
}
