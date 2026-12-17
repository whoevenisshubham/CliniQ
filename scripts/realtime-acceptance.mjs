import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { createHmac, randomBytes, randomUUID } from "node:crypto";

export const ALLOWED_PREVIEW_REF = "vjlbulywfkixfdsibqgc";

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
  const m = String(url ?? "").match(/^https:\/\/([a-z0-9-]+)\.supabase\.co$/i);
  return m ? m[1] : null;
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
        "Refusing --live Realtime acceptance without CONFIRM_REMOTE_SYNTHETIC_MUTATION=true (temporary synthetic sessions/users are created and deleted).",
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

function subscribeWithTimeout(channel, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`SUBSCRIBE_TIMEOUT_${timeoutMs}MS`)), timeoutMs);
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        clearTimeout(timer);
        resolve("SUBSCRIBED");
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        clearTimeout(timer);
        resolve(status);
      }
    });
  });
}

async function runLiveRealtimeAcceptance(env) {
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  const demoSecret = env.DEMO_SESSION_SECRET.trim();

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 1. Check required M8/M8.2 schema objects BEFORE creating any temporary actors/sessions
  const { error: schemaAuditErr } = await admin
    .from("demo_cleanup_operator_audit")
    .select("id")
    .limit(1);
  if (schemaAuditErr) {
    throw new Error(
      `BLOCKED_SCHEMA_NOT_APPLIED: demo_cleanup_operator_audit unavailable (${schemaAuditErr.code ?? "error"}). Apply forward migrations first.`
    );
  }

  const runSuffix = randomUUID().slice(0, 8);
  const userIds = [];
  const sessionIds = [];
  const workspaceIds = [];
  const clientsToRemove = [];

  try {
    const password = `SynRt!${randomBytes(12).toString("hex")}`;
    const actors = [];

    for (const label of ["a", "b"]) {
      const email = `realtime-acc-${runSuffix}-${label}@cliniq.invalid`;
      const { data: createdAuth, error: authErr } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });
      if (authErr || !createdAuth?.user) {
        throw new Error(`AUTH_CREATE_FAILED: ${authErr?.message ?? "unknown"}`);
      }
      userIds.push(createdAuth.user.id);

      const appId = randomUUID();
      const { error: userErr } = await admin.from("users").insert({
        id: appId,
        auth_user_id: createdAuth.user.id,
        email,
        name: `Synthetic Realtime ${label.toUpperCase()}`,
        role: "doctor",
        is_demo: true,
        is_active: true,
      });
      if (userErr) throw new Error(`APP_USER_INSERT_FAILED: ${userErr.code}`);

      const anonClient = createClient(url, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: signInData, error: signInErr } = await anonClient.auth.signInWithPassword({
        email,
        password,
      });
      if (signInErr || !signInData.session) {
        throw new Error(`AUTH_SIGNIN_FAILED: ${signInErr?.message ?? "missing session"}`);
      }

      const tokenParts = signInData.session.access_token.split(".");
      const claims = JSON.parse(Buffer.from(tokenParts[1], "base64url").toString("utf8"));
      const authSessionId = claims.session_id;
      if (!authSessionId) throw new Error("JWT_MISSING_SESSION_ID");

      const rawToken = randomBytes(24).toString("hex");
      const tokenHash = createHmac("sha256", demoSecret).update(rawToken).digest("hex");
      const { data: provData, error: provErr } = await admin.rpc("provision_demo_session", {
        p_app_user_id: appId,
        p_role: "doctor",
        p_token_hash: tokenHash,
        p_auth_session_id: authSessionId,
        p_ttl_minutes: 15,
        p_idle_minutes: 15,
      });
      if (provErr || !provData?.workspaceId || !provData?.sessionId) {
        throw new Error(`PROVISION_FAILED: ${provErr?.message ?? provData?.reason ?? "unknown"}`);
      }
      sessionIds.push(provData.sessionId);
      workspaceIds.push(provData.workspaceId);
      actors.push({
        label,
        appId,
        authUserId: createdAuth.user.id,
        client: anonClient,
        sessionId: provData.sessionId,
        workspaceId: provData.workspaceId,
      });
    }

    const [actorA, actorB] = actors;
    const topicA = `clinic-queue:${actorA.workspaceId}`;
    let receivedByA = 0;
    let receivedByB = 0;

    const chA = actorA.client
      .channel(topicA, { config: { private: true } })
      .on("broadcast", { event: "clinic_event" }, () => {
        receivedByA += 1;
      });
    clientsToRemove.push([actorA.client, chA]);

    const subStatusA = await subscribeWithTimeout(chA);
    if (subStatusA !== "SUBSCRIBED") {
      throw new Error(`SAME_WORKSPACE_SUBSCRIBE_FAILED: ${subStatusA}`);
    }

    // Cross-workspace subscriber MUST NOT receive actorA's private topic
    const chCross = actorB.client
      .channel(topicA, { config: { private: true } })
      .on("broadcast", { event: "clinic_event" }, () => {
        receivedByB += 1;
      });
    clientsToRemove.push([actorB.client, chCross]);
    const crossStatus = await subscribeWithTimeout(chCross, 5000).catch(() => "BLOCKED");

    const pubChannel = admin.channel(topicA, { config: { private: true } });
    const sendRes = await pubChannel.httpSend("clinic_event", {
      type: "queue.updated",
      workspaceId: actorA.workspaceId,
      emittedAt: new Date().toISOString(),
    });
    await admin.removeChannel(pubChannel);
    if (!sendRes?.success) {
      throw new Error(`HTTP_SEND_FAILED: ${JSON.stringify(sendRes)}`);
    }

    await new Promise((r) => setTimeout(r, 1000));
    if (receivedByA < 1) {
      throw new Error("BROADCAST_NOT_RECEIVED_BY_AUTHORIZED_CLIENT");
    }
    if (receivedByB > 0) {
      throw new Error("CROSS_WORKSPACE_BROADCAST_LEAKED");
    }

    // Retire actorA session and assert new subscribe is denied
    await admin.rpc("retire_demo_session", { p_session_id: actorA.sessionId });
    const retiredClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: sData } = await actorA.client.auth.getSession();
    if (sData.session) {
      await retiredClient.auth.setSession(sData.session);
    }
    const chRetired = retiredClient.channel(topicA, { config: { private: true } });
    clientsToRemove.push([retiredClient, chRetired]);
    const retiredStatus = await subscribeWithTimeout(chRetired, 5000).catch(() => "DENIED");
    if (retiredStatus === "SUBSCRIBED") {
      throw new Error("RETIRED_SESSION_SUBSCRIBE_ALLOWED");
    }

    return {
      mode: "live-verified",
      targetRef: ALLOWED_PREVIEW_REF,
      sameWorkspaceSubscribed: true,
      sameWorkspaceReceived: receivedByA,
      crossWorkspaceStatus: crossStatus,
      crossWorkspaceReceived: receivedByB,
      retiredSessionStatus: retiredStatus,
    };
  } finally {
    for (const [client, ch] of clientsToRemove) {
      await client.removeChannel(ch).catch(() => {});
    }
    for (const wsId of workspaceIds) {
      await admin.from("workspace_memberships").delete().eq("workspace_id", wsId);
    }
    for (const sId of sessionIds) {
      await admin.rpc("retire_demo_session", { p_session_id: sId }).catch(() => {});
      await admin.from("demo_sessions").delete().eq("id", sId);
    }
    for (const wsId of workspaceIds) {
      await admin.from("workspaces").delete().eq("id", wsId);
    }
    for (const uId of userIds) {
      await admin.from("users").delete().eq("auth_user_id", uId);
      await admin.auth.admin.deleteUser(uId).catch(() => {});
    }
  }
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

  const report = await runLiveRealtimeAcceptance(process.env);
  console.log(JSON.stringify(report, null, 2));
}

if (
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith("realtime-acceptance.mjs")
) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
