import { describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import {
  classifyRealtimeSubscribeResult,
  sanitizeRealtimeError,
  runLiveRealtimeAcceptance,
} from "../../scripts/realtime-acceptance.mjs";

function fakeJwtWithSession(sessionId: string): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ sub: "auth-sub", session_id: sessionId })).toString(
    "base64url"
  );
  return `${header}.${payload}.sig`;
}

describe("M8.3 Realtime acceptance classifier & strict RPC/cleanup runner", () => {
  it("distinguishes explicit auth denial from timeouts, closures, network failures, and generic channel errors", () => {
    expect(
      classifyRealtimeSubscribeResult({ status: "SUBSCRIBED", durationMs: 25 })
    ).toMatchObject({ outcome: "SUBSCRIBED", isAuthDenied: false });

    expect(
      classifyRealtimeSubscribeResult({
        status: "CHANNEL_ERROR",
        err: new Error("You do not have permissions to read from this Channel topic: clinic-queue:ws"),
        durationMs: 40,
      })
    ).toMatchObject({ outcome: "EXPLICIT_AUTH_DENIED", isAuthDenied: true });

    expect(
      classifyRealtimeSubscribeResult({
        status: "CHANNEL_ERROR",
        err: Object.assign(new Error("Access refused"), { code: "42501" }),
      })
    ).toMatchObject({ outcome: "EXPLICIT_AUTH_DENIED", isAuthDenied: true });

    // Timeouts, closures, network errors, and generic unknown CHANNEL_ERROR MUST NEVER be classified as auth denial!
    expect(
      classifyRealtimeSubscribeResult({ status: "TIMED_OUT", timedOut: true })
    ).toMatchObject({ outcome: "TIMED_OUT", isAuthDenied: false });

    expect(
      classifyRealtimeSubscribeResult({
        status: "SUBSCRIBED",
        timedOut: true,
        err: new Error("deadline"),
      })
    ).toMatchObject({ outcome: "TIMED_OUT", isAuthDenied: false });

    expect(classifyRealtimeSubscribeResult({ status: "CLOSED" })).toMatchObject({
      outcome: "CLOSED",
      isAuthDenied: false,
    });

    expect(
      classifyRealtimeSubscribeResult({
        status: "CHANNEL_ERROR",
        err: new Error("ECONNREFUSED websocket handshake failed"),
      })
    ).toMatchObject({ outcome: "NETWORK_ERROR", isAuthDenied: false });

    expect(
      classifyRealtimeSubscribeResult({
        status: "CHANNEL_ERROR",
        err: new Error("Internal server error during policy check"),
      })
    ).toMatchObject({ outcome: "INCONCLUSIVE", isAuthDenied: false });

    expect(
      classifyRealtimeSubscribeResult({
        status: "CHANNEL_ERROR",
        err: new Error("Policy evaluation timed out"),
      })
    ).toMatchObject({ outcome: "INCONCLUSIVE", isAuthDenied: false });

    expect(
      classifyRealtimeSubscribeResult({
        status: "CHANNEL_ERROR",
        err: Object.assign(new Error("Unexpected server error"), { code: "500" }),
      })
    ).toMatchObject({ outcome: "INCONCLUSIVE", isAuthDenied: false });

    expect(
      classifyRealtimeSubscribeResult({
        status: "CHANNEL_ERROR",
        err: new Error("error"),
      })
    ).toMatchObject({ outcome: "INCONCLUSIVE", isAuthDenied: false });

    expect(
      classifyRealtimeSubscribeResult({
        status: undefined,
        err: new Error("missing status"),
      })
    ).toMatchObject({ outcome: "INCONCLUSIVE", isAuthDenied: false });
  });

  it("sanitizes JWTs, Bearer tokens, and Supabase keys in error reports", () => {
    const jwt = fakeJwtWithSession("sid-secret");
    const clean = sanitizeRealtimeError(
      new Error(`Denied for ${jwt} with Bearer raw_bearer_tok and sb_secret_mysecretkey123456`)
    );
    expect(clean?.message).not.toContain(jwt);
    expect(clean?.message).not.toContain("raw_bearer_tok");
    expect(clean?.message).not.toContain("sb_secret_mysecretkey123456");
    expect(clean?.message).toContain("[REDACTED_JWT]");
    expect(clean?.message).toContain("Bearer [REDACTED]");
    expect(clean?.message).toContain("[REDACTED_KEY]");
  });

  function buildMockClients({
    actorBSubscribeResult = {
      status: "CHANNEL_ERROR",
      err: new Error("You do not have permissions to read from this Channel topic"),
    },
    retiredSubscribeResult = {
      status: "CHANNEL_ERROR",
      err: new Error("Unauthorized RLS policy denied"),
    },
    retireResult = { retired: true },
    cleanupResult = { cleaned: true },
    removeChannelResult = "ok",
    residualActiveSessions = [] as Array<{ id: string; status: string }>,
    deliverToActorB = false,
    failActorBProvision = false,
    leaveUserLinked = false,
    getUserByIdError = { status: 404, message: "not found" } as Record<string, unknown> | null,
    throwOnSecondChannelRemove = false,
  } = {}) {
    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const createdAuthIds: string[] = [];
    const unlinkedAppUsers = new Set<string>();
    const wsIds = [randomUUID(), randomUUID()];
    const sessIds = [randomUUID(), randomUUID()];
    let actorIdx = 0;
    let channelRemoveCalls = 0;
    const retiredWorkspaces = new Set<string>();
    const activeBroadcastCallbacks: Array<(msg: unknown) => void> = [];
    let crossBroadcastCb: ((msg: unknown) => void) | null = null;

    const queryBuilder = (table: string) => {
      const state: { action?: string; col?: string; val?: unknown; statusFilter?: string; updatePayload?: Record<string, unknown> } = {};
      const chain: Record<string, unknown> = {
        select: () => chain,
        limit: async () => ({ data: [{ id: randomUUID() }], error: null }),
        eq: (col: string, val: unknown) => {
          state.col = col;
          state.val = val;
          if (col === "status") state.statusFilter = String(val);
          if (table === "users" && state.action === "update" && col === "id" && !leaveUserLinked) {
            unlinkedAppUsers.add(String(val));
          }
          return chain;
        },
        in: (col: string, val: unknown[]) => {
          state.col = col;
          state.val = val;
          return chain;
        },
        is: () => chain,
        single: async () => {
          if (table === "demo_sessions") {
            return { data: { status: retiredWorkspaces.size > 0 ? "retired" : "active" }, error: null };
          }
          if (table === "users") {
            const id = String(state.val ?? "");
            const isUnlinked = unlinkedAppUsers.has(id);
            return {
              data: { id, auth_user_id: isUnlinked ? null : "still-linked", is_active: !isUnlinked },
              error: null,
            };
          }
          return { data: null, error: null };
        },
        insert: () => Promise.resolve({ error: null }),
        update: (payload: Record<string, unknown>) => {
          state.action = "update";
          state.updatePayload = payload;
          return chain;
        },
        then: (resolve: (v: unknown) => void) => {
          if (table === "demo_sessions" && state.statusFilter === "active") {
            return Promise.resolve({ data: residualActiveSessions, error: null }).then(resolve);
          }
          return Promise.resolve({ data: [], error: null }).then(resolve);
        },
      };
      return chain;
    };

    const makeChannel = (topic: string, ownerTag: "admin" | "anon") => {
      const listeners: Array<(msg: unknown) => void> = [];
      let subCount = 0;
      const ch = {
        on: (_type: string, _filter: unknown, cb: (msg: unknown) => void) => {
          listeners.push(cb);
          return ch;
        },
        subscribe: (cb: (status: string, err?: Error) => void) => {
          subCount += 1;
          queueMicrotask(() => {
            if (ownerTag === "anon" && topic.startsWith("public-probe-")) {
              cb("CHANNEL_ERROR", new Error("Private channels only: unauthorized public join"));
              return;
            }
            if (retiredWorkspaces.has(topic) && subCount === 1) {
              if (retiredSubscribeResult.err) {
                cb(retiredSubscribeResult.status, retiredSubscribeResult.err);
              } else {
                cb(retiredSubscribeResult.status);
              }
              return;
            }
            // Actor B subscribing to Actor A's topic
            if (listeners.length > 0 && activeBroadcastCallbacks.length >= 1 && !crossBroadcastCb) {
              crossBroadcastCb = listeners[0];
              if (actorBSubscribeResult.err) {
                cb(actorBSubscribeResult.status, actorBSubscribeResult.err);
              } else {
                cb(actorBSubscribeResult.status);
              }
              return;
            }
            if (listeners[0]) {
              activeBroadcastCallbacks.push(listeners[0]);
            }
            cb("SUBSCRIBED");
          });
          return ch;
        },
        httpSend: async (_event: string, payload: unknown) => {
          for (const fn of activeBroadcastCallbacks) {
            fn({ payload });
          }
          if (deliverToActorB && crossBroadcastCb) {
            crossBroadcastCb({ payload });
          }
          return { success: true };
        },
      };
      return ch;
    };

    const adminClient = {
      from: (table: string) => queryBuilder(table),
      rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        if (fn === "provision_demo_session") {
          const i = actorIdx++;
          if (failActorBProvision && i === 1) {
            return { data: null, error: { message: "SIMULATED_SECOND_ACTOR_PROVISION_FAIL" } };
          }
          return { data: { sessionId: sessIds[i], workspaceId: wsIds[i] }, error: null };
        }
        if (fn === "retire_demo_session") {
          if (retireResult.retired) {
            retiredWorkspaces.add(`clinic-queue:${wsIds[0]}`);
          }
          return { data: retireResult, error: null };
        }
        if (fn === "cleanup_demo_session") {
          return { data: cleanupResult, error: null };
        }
        return { data: null, error: null };
      }),
      auth: {
        admin: {
          createUser: vi.fn(async () => {
            const id = randomUUID();
            createdAuthIds.push(id);
            return { data: { user: { id } }, error: null };
          }),
          deleteUser: vi.fn(async (id: string) => {
            const idx = createdAuthIds.indexOf(id);
            if (idx !== -1) createdAuthIds.splice(idx, 1);
            return { data: {}, error: null };
          }),
          getUserById: vi.fn(async (id: string) => {
            if (createdAuthIds.includes(id)) {
              return { data: { user: { id } }, error: null };
            }
            return { data: { user: null }, error: getUserByIdError };
          }),
        },
      },
      channel: (topic: string) => makeChannel(topic, "admin"),
      removeChannel: vi.fn(async () => {
        channelRemoveCalls += 1;
        if (throwOnSecondChannelRemove && channelRemoveCalls === 2) {
          throw new Error("SIMULATED_REMOVE_CHANNEL_THROW");
        }
        return removeChannelResult;
      }),
    };

    const makeAnonClient = () => {
      const idx = Math.min(actorIdx, 1);
      return {
        auth: {
          signInWithPassword: vi.fn(async () => ({
            data: { session: { access_token: fakeJwtWithSession(`auth-sid-${idx}-${randomUUID()}`) } },
            error: null,
          })),
        },
        channel: (topic: string) => makeChannel(topic, "anon"),
        removeChannel: vi.fn(async () => {
          channelRemoveCalls += 1;
          if (throwOnSecondChannelRemove && channelRemoveCalls === 2) {
            throw new Error("SIMULATED_REMOVE_CHANNEL_THROW");
          }
          return removeChannelResult;
        }),
      };
    };

    const createSupabaseClient = (key: string) =>
      key === "service-role" ? adminClient : makeAnonClient();

    return { createSupabaseClient, rpcCalls, createdAuthIds };
  }

  const baseEnv = {
    NEXT_PUBLIC_SUPABASE_URL: "https://vjlbulywfkixfdsibqgc.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "service-role",
    DEMO_SESSION_SECRET: "d".repeat(40),
  };

  it("sends exact M7.2 RPC contracts, verifies delivery/denials, and passes verified cleanup", async () => {
    const { createSupabaseClient, rpcCalls } = buildMockClients();
    const res = await runLiveRealtimeAcceptance(baseEnv, {
      runId: "testrun1",
      createSupabaseClient,
    });

    expect(res.ok).toBe(true);
    expect(res.assertions.ok).toBe(true);
    expect(res.cleanup.ok).toBe(true);
    expect(res.cleanup.expectedRetainedRecords).toHaveLength(2);
    expect(res.cleanup.unexpectedResidualRecords).toHaveLength(0);

    // Exact provision_demo_session argument names MUST match M7.2 SQL contract
    const provCalls = rpcCalls.filter((c) => c.fn === "provision_demo_session");
    expect(provCalls).toHaveLength(2);
    for (const c of provCalls) {
      expect(Object.keys(c.args).sort()).toEqual([
        "p_auth_session_id",
        "p_idle_minutes",
        "p_owner_auth_user_id",
        "p_owner_user_id",
        "p_role",
        "p_session_token_hash",
        "p_ttl_minutes",
      ]);
      expect(c.args).not.toHaveProperty("p_app_user_id");
      expect(c.args).not.toHaveProperty("p_token_hash");
    }

    // Exact retire_demo_session argument names MUST match M7.2 SQL contract
    const retireCalls = rpcCalls.filter((c) => c.fn === "retire_demo_session");
    expect(retireCalls).toHaveLength(2);
    for (const c of retireCalls) {
      expect(Object.keys(c.args).sort()).toEqual([
        "p_auth_session_id",
        "p_owner_user_id",
        "p_session_id",
        "p_token_hash",
      ]);
    }
  });

  it("fails cross-workspace isolation on TIMED_OUT or unexpected SUBSCRIBED (never false-positive PASS)", async () => {
    const timeoutMock = buildMockClients({
      actorBSubscribeResult: { status: "TIMED_OUT", err: undefined as unknown as Error },
    });
    const timeoutRes = await runLiveRealtimeAcceptance(baseEnv, {
      runId: "timeout1",
      createSupabaseClient: timeoutMock.createSupabaseClient,
    });
    expect(timeoutRes.ok).toBe(false);
    expect(timeoutRes.assertions.ok).toBe(false);
    expect(timeoutRes.assertions.steps.crossWorkspaceDenial).toMatchObject({ status: "INCONCLUSIVE" });

    const subMock = buildMockClients({
      actorBSubscribeResult: { status: "SUBSCRIBED", err: undefined as unknown as Error },
    });
    const subRes = await runLiveRealtimeAcceptance(baseEnv, {
      runId: "subleak1",
      createSupabaseClient: subMock.createSupabaseClient,
    });
    expect(subRes.ok).toBe(false);
    expect(subRes.assertions.failures).toContain("CROSS_WORKSPACE_SUBSCRIBED");
  });

  it("stops retired-session test if retire_demo_session fails with ownership mismatch", async () => {
    const mock = buildMockClients({
      retireResult: { retired: false, reason: "OWNERSHIP_MISMATCH" } as unknown as { retired: boolean },
    });
    const res = await runLiveRealtimeAcceptance(baseEnv, {
      runId: "retirefail",
      createSupabaseClient: mock.createSupabaseClient,
    });
    expect(res.ok).toBe(false);
    expect(res.assertions.error).toContain("RETIRE_SESSION_FAILED");
    expect(res.assertions.steps.retiredSessionDenial).toMatchObject({
      status: "FAIL",
      reason: "OWNERSHIP_MISMATCH",
    });
  });

  it("fails the runner if cleanup errors or residual records remain even when assertions pass", async () => {
    const resMock = buildMockClients({
      residualActiveSessions: [{ id: randomUUID(), status: "active" }],
    });
    const res = await runLiveRealtimeAcceptance(baseEnv, {
      runId: "residu1",
      createSupabaseClient: resMock.createSupabaseClient,
    });
    expect(res.assertions.ok).toBe(true);
    expect(res.cleanup.ok).toBe(false);
    expect(res.cleanup.unexpectedResidualRecords).toHaveLength(1);
    expect(res.ok).toBe(false);
  });

  it("cleans up partial Actor A + Auth users cleanly when Actor B provisioning fails, preserving original error", async () => {
    const partialMock = buildMockClients({ failActorBProvision: true });
    const res = await runLiveRealtimeAcceptance(baseEnv, {
      runId: "part1",
      createSupabaseClient: partialMock.createSupabaseClient,
    });
    expect(res.ok).toBe(false);
    expect(res.assertions.error).toContain("SIMULATED_SECOND_ACTOR_PROVISION_FAIL");
    expect(res.cleanup.ok).toBe(true);
    expect(partialMock.createdAuthIds).toHaveLength(0);
    expect(res.cleanup.expectedRetainedRecords).toHaveLength(1);
  });

  it("enforces M8.4 cleanup verification: Auth rate-limit/5xx, user unlink readback, removeChannel contract, and partial throws", async () => {
    // 1. Throwing inside one cleanup step preserves assertion error and still deletes Auth users & retires sessions
    const throwMock = buildMockClients({
      failActorBProvision: false,
      actorBSubscribeResult: { status: "SUBSCRIBED", err: undefined as unknown as Error },
      throwOnSecondChannelRemove: true,
    });
    const throwRes = await runLiveRealtimeAcceptance(baseEnv, {
      runId: "throw1",
      createSupabaseClient: throwMock.createSupabaseClient,
    });
    expect(throwRes.assertions.error).toContain("CROSS_WORKSPACE_SUBSCRIBED");
    expect(throwRes.cleanup.ok).toBe(false);
    expect(throwRes.cleanup.errors.some((e) => e.includes("SIMULATED_REMOVE_CHANNEL_THROW"))).toBe(true);
    expect(throwMock.createdAuthIds).toHaveLength(0);
    expect(throwRes.cleanup.expectedRetainedRecords).toHaveLength(2);

    // 2. Non-404 getUserById failure (e.g. 429 rate limit or 503) fails cleanup verification cleanly
    const rateMock = buildMockClients({
      getUserByIdError: { status: 429, message: "rate limit exceeded" },
    });
    const rateRes = await runLiveRealtimeAcceptance(baseEnv, {
      runId: "rate1",
      createSupabaseClient: rateMock.createSupabaseClient,
    });
    expect(rateRes.assertions.ok).toBe(true);
    expect(rateRes.cleanup.ok).toBe(false);
    expect(rateRes.cleanup.errors.some((e) => e.startsWith("VERIFY_AUTH_USER_INCONCLUSIVE("))).toBe(true);

    // 3. Unverified user unlink (auth_user_id still populated on readback) fails cleanup
    const linkedMock = buildMockClients({ leaveUserLinked: true });
    const linkedRes = await runLiveRealtimeAcceptance(baseEnv, {
      runId: "linked1",
      createSupabaseClient: linkedMock.createSupabaseClient,
    });
    expect(linkedRes.cleanup.ok).toBe(false);
    expect(linkedRes.cleanup.errors.some((e) => e.startsWith("USER_UNLINK_MISMATCH("))).toBe(true);

    // 4. Unexpected removeChannel() return value (!== "ok") fails cleanup
    const badRemoveMock = buildMockClients({ removeChannelResult: "error" });
    const badRemoveRes = await runLiveRealtimeAcceptance(baseEnv, {
      runId: "rembad1",
      createSupabaseClient: badRemoveMock.createSupabaseClient,
    });
    expect(badRemoveRes.cleanup.ok).toBe(false);
    expect(badRemoveRes.cleanup.errors.some((e) => e.startsWith("CHANNEL_REMOVE_ERROR("))).toBe(true);
  });
});
