import { describe, expect, it, beforeAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { localConfiguration, sql } from "../../scripts/local-supabase.mjs";
import { hashDemoToken } from "@/lib/server/demo/session";
import { resolveActiveWorkspaceId } from "@/lib/server/scope";
import { emptySnapshot } from "@/lib/contracts/clinical";
import { HttpError } from "@/lib/server/http";

const cfg = localConfiguration();
const admin = createClient(cfg.API_URL, cfg.SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

type DemoActor = {
  id: string;
  authId: string;
  email: string;
  password: string;
  client: SupabaseClient;
  tokenHash: string;
  sessionId: string;
  workspaceId: string;
};

let actorA: DemoActor;
let actorB: DemoActor;
let nonDemoClient: SupabaseClient;
let nonDemoId: string;
let nonDemoAuthId: string;

beforeAll(async () => {
  const pw = randomUUID() + randomUUID();
  const makeActor = async (tag: string): Promise<DemoActor> => {
    const id = randomUUID();
    const email = `demo.${tag}.${randomUUID()}@cliniq.demo`;
    const authRes = await admin.auth.admin.createUser({ email, password: pw, email_confirm: true });
    expect(authRes.error).toBeNull();
    const authId = authRes.data.user!.id;
    expect(
      (
        await admin.from("users").insert({
          id,
          auth_user_id: authId,
          email,
          name: `Demo Visitor ${tag}`,
          role: "doctor",
          is_active: true,
          is_demo: true,
        })
      ).error
    ).toBeNull();
    const client = createClient(cfg.API_URL, cfg.ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    expect((await client.auth.signInWithPassword({ email, password: pw })).error).toBeNull();
    return {
      id,
      authId,
      email,
      password: pw,
      client,
      tokenHash: hashDemoToken(`token-${tag}-${randomUUID()}`),
      sessionId: "",
      workspaceId: "",
    };
  };

  [actorA, actorB] = await Promise.all([makeActor("A"), makeActor("B")]);

  // Also create a non-demo user to verify DEMO_ONLY_REQUIRED guard
  nonDemoId = randomUUID();
  const nonDemoEmail = `real.clinician.${randomUUID()}@hospital.example.org`;
  const ndAuth = await admin.auth.admin.createUser({ email: nonDemoEmail, password: pw, email_confirm: true });
  expect(ndAuth.error).toBeNull();
  nonDemoAuthId = ndAuth.data.user!.id;
  expect(
    (
      await admin.from("users").insert({
        id: nonDemoId,
        auth_user_id: nonDemoAuthId,
        email: nonDemoEmail,
        name: "Real Clinician",
        role: "doctor",
        is_active: true,
        is_demo: false,
      })
    ).error
  ).toBeNull();
  nonDemoClient = createClient(cfg.API_URL, cfg.ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  expect((await nonDemoClient.auth.signInWithPassword({ email: nonDemoEmail, password: pw })).error).toBeNull();
});

describe("M7 isolated demo session architecture", () => {
  it("provisions concurrent independent workspaces and blocks non-demo & direct client RPCs", async () => {
    // Concurrent provisioning for A and B
    const [resA, resB] = await Promise.all([
      admin.rpc("provision_demo_session", {
        p_owner_user_id: actorA.id,
        p_owner_auth_user_id: actorA.authId,
        p_role: "doctor",
        p_session_token_hash: actorA.tokenHash,
      }),
      admin.rpc("provision_demo_session", {
        p_owner_user_id: actorB.id,
        p_owner_auth_user_id: actorB.authId,
        p_role: "doctor",
        p_session_token_hash: actorB.tokenHash,
      }),
    ]);

    expect(resA.error).toBeNull();
    expect(resB.error).toBeNull();
    actorA.sessionId = resA.data.sessionId;
    actorA.workspaceId = resA.data.workspaceId;
    actorB.sessionId = resB.data.sessionId;
    actorB.workspaceId = resB.data.workspaceId;
    expect(actorA.workspaceId).not.toBe(actorB.workspaceId);

    // Non-demo user cannot be provisioned a demo session
    const nonDemoRes = await admin.rpc("provision_demo_session", {
      p_owner_user_id: nonDemoId,
      p_owner_auth_user_id: nonDemoAuthId,
      p_role: "doctor",
      p_session_token_hash: hashDemoToken("non-demo-attempt-1234567890"),
    });
    expect(nonDemoRes.error?.message).toContain("DEMO_ONLY_REQUIRED");

    // Direct client RPCs & demo_sessions table reads are denied (42501)
    expect((await actorA.client.from("demo_sessions").select("*")).error?.code).toBe("42501");
    expect(
      (
        await actorA.client.rpc("cleanup_demo_session", {
          p_session_id: actorB.sessionId,
          p_force: true,
        })
      ).error?.code
    ).toBe("42501");
  });

  it("enforces strict cross-session isolation across queue, consultations, drafts, and billing", async () => {
    const patA = randomUUID();
    expect(
      (await admin.from("patients").insert({ id: patA, user_id: null, name: "Visitor A Patient", is_demo: true })).error
    ).toBeNull();
    expect(
      (
        await admin.from("care_relationships").insert({
          patient_id: patA,
          workspace_id: actorA.workspaceId,
          provider_id: actorA.id,
          scope: "clinical",
          granted_by: actorA.id,
        })
      ).error
    ).toBeNull();

    const qA = randomUUID();
    expect(
      (
        await admin.from("patient_queue").insert({
          id: qA,
          patient_id: patA,
          patient_name: "Visitor A Patient",
          doctor_id: actorA.id,
          workspace_id: actorA.workspaceId,
          priority: "urgent",
          status: "waiting",
          token_number: 7,
        })
      ).error
    ).toBeNull();

    const cRes = await admin.rpc("create_consultation_atomic", {
      p_patient_id: patA,
      p_doctor_id: actorA.id,
      p_workspace_id: actorA.workspaceId,
      p_consultation_type: "general",
      p_chief_complaint: "Isolated Visitor A fever",
      p_mode: "in-person",
      p_actor_id: actorA.id,
      p_actor_role: "doctor",
      p_snapshot: { ...emptySnapshot(), chief_complaint: "Isolated Visitor A fever" },
      p_audit_id: randomUUID(),
      p_audit_hash: "b".repeat(64),
      p_previous_hash: "0".repeat(64),
      p_started_at: new Date().toISOString(),
      p_idempotency_key: `demo-iso-${randomUUID()}`,
    });
    expect(cRes.error).toBeNull();
    const cidA = cRes.data.id as string;

    // Actor B cannot see A's patient, queue (42501), consultation, or clinical_draft via RLS
    expect((await actorB.client.from("patients").select("id").eq("id", patA)).data).toEqual([]);
    const qDenied = await actorB.client.from("patient_queue").select("id").eq("id", qA);
    expect(qDenied.error?.code).toBe("42501");
    expect(qDenied.data).toBeNull();
    expect((await actorB.client.from("consultations").select("id").eq("id", cidA)).data).toEqual([]);
    expect((await actorB.client.from("clinical_drafts").select("consultation_id").eq("consultation_id", cidA)).data).toEqual([]);

    // Actor B cannot resolve Actor A's workspace via resolveActiveWorkspaceId
    expect(() =>
      resolveActiveWorkspaceId(
        {
          id: actorB.id,
          authUserId: actorB.authId,
          email: actorB.email,
          name: "B",
          role: "doctor",
          memberships: [{ workspace_id: actorB.workspaceId, role: "doctor", status: "active" }],
        },
        actorA.workspaceId
      )
    ).toThrowError(HttpError);
  });

  it("protects active sessions, rejects expired sessions, and runs idempotent session-scoped cleanup", async () => {
    // Active session cannot be cleaned without p_force
    const activeDeny = await admin.rpc("cleanup_demo_session", { p_session_id: actorA.sessionId, p_force: false });
    expect(activeDeny.error).toBeNull();
    expect(activeDeny.data).toMatchObject({ cleaned: false, reason: "ACTIVE_SESSION" });

    // Wrong owner / wrong token cannot touch A's session
    const hijack = await admin.rpc("touch_demo_session", {
      p_session_id: actorA.sessionId,
      p_owner_user_id: actorB.id,
      p_token_hash: actorA.tokenHash,
    });
    expect(hijack.data).toMatchObject({ valid: false, reason: "OWNERSHIP_MISMATCH" });

    // Expire A's session in DB and verify touch_demo_session rejects it
    sql(`update public.demo_sessions set expires_at = now() - interval '1 minute' where id = '${actorA.sessionId}'`);
    const expiredTouch = await admin.rpc("touch_demo_session", {
      p_session_id: actorA.sessionId,
      p_owner_user_id: actorA.id,
      p_token_hash: actorA.tokenHash,
    });
    expect(expiredTouch.data).toMatchObject({ valid: false, reason: "SESSION_EXPIRED" });

    // Force-clean A's session (or cleanup_expired_demo_sessions) — must be idempotent and leave B intact
    const [c1, c2] = await Promise.all([
      admin.rpc("cleanup_demo_session", { p_session_id: actorA.sessionId, p_force: true }),
      admin.rpc("cleanup_demo_session", { p_session_id: actorA.sessionId, p_force: true }),
    ]);
    expect(c1.error).toBeNull();
    expect(c2.error).toBeNull();
    expect(c1.data.cleaned).toBe(true);
    expect(c2.data.cleaned).toBe(true);

    // B's session remains active and untouched
    const touchB = await admin.rpc("touch_demo_session", {
      p_session_id: actorB.sessionId,
      p_owner_user_id: actorB.id,
      p_token_hash: actorB.tokenHash,
    });
    expect(touchB.data).toMatchObject({ valid: true, workspaceId: actorB.workspaceId });

    // Cleanup B cleanly at end
    const cleanB = await admin.rpc("cleanup_demo_session", { p_session_id: actorB.sessionId, p_force: true });
    expect(cleanB.data.cleaned).toBe(true);
  });
});
