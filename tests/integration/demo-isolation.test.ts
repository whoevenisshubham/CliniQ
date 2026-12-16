import { describe, expect, it, beforeAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { localConfiguration, sql } from "../../scripts/local-supabase.mjs";
import { hashDemoToken, extractAuthSessionId } from "@/lib/server/demo/session";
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
          queue_number: 7,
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

describe("M7.1 same-account concurrency, baseline immutability, and Storage isolation", () => {
  it("isolates two concurrent browser sessions signed into the EXACT SAME @cliniq.demo account at RLS and PostgREST", async () => {
    const pw = randomUUID() + randomUUID();
    const sharedUserId = randomUUID();
    const sharedEmail = `shared.dr.${randomUUID()}@cliniq.demo`;
    const authCreate = await admin.auth.admin.createUser({ email: sharedEmail, password: pw, email_confirm: true });
    expect(authCreate.error).toBeNull();
    const sharedAuthId = authCreate.data.user!.id;

    expect(
      (
        await admin.from("users").insert({
          id: sharedUserId,
          auth_user_id: sharedAuthId,
          email: sharedEmail,
          name: "Shared Demo Doctor",
          role: "doctor",
          is_active: true,
          is_demo: true,
        })
      ).error
    ).toBeNull();

    // Two independent Supabase Auth sessions for the EXACT SAME account
    const client1 = createClient(cfg.API_URL, cfg.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const client2 = createClient(cfg.API_URL, cfg.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const [s1, s2] = await Promise.all([
      client1.auth.signInWithPassword({ email: sharedEmail, password: pw }),
      client2.auth.signInWithPassword({ email: sharedEmail, password: pw }),
    ]);
    expect(s1.error).toBeNull();
    expect(s2.error).toBeNull();

    const authSid1 = extractAuthSessionId(s1.data.session?.access_token);
    const authSid2 = extractAuthSessionId(s2.data.session?.access_token);
    expect(authSid1).toBeTruthy();
    expect(authSid2).toBeTruthy();
    expect(authSid1).not.toBe(authSid2);

    // Before provisioning, RLS must FAIL CLOSED (current_app_user_id() returns NULL)
    expect((await client1.from("users").select("id")).data).toEqual([]);

    const [p1, p2] = await Promise.all([
      admin.rpc("provision_demo_session", {
        p_owner_user_id: sharedUserId,
        p_owner_auth_user_id: sharedAuthId,
        p_role: "doctor",
        p_session_token_hash: hashDemoToken("same-account-1-" + randomUUID()),
        p_ttl_minutes: 120,
        p_idle_minutes: 30,
        p_auth_session_id: authSid1,
      }),
      admin.rpc("provision_demo_session", {
        p_owner_user_id: sharedUserId,
        p_owner_auth_user_id: sharedAuthId,
        p_role: "doctor",
        p_session_token_hash: hashDemoToken("same-account-2-" + randomUUID()),
        p_ttl_minutes: 120,
        p_idle_minutes: 30,
        p_auth_session_id: authSid2,
      }),
    ]);
    expect(p1.error).toBeNull();
    expect(p2.error).toBeNull();
    const ws1 = p1.data.workspaceId as string;
    const ws2 = p2.data.workspaceId as string;
    expect(ws1).not.toBe(ws2);

    // Each client sees ONLY its own workspace in workspace_memberships and workspaces
    const wm1 = await client1.from("workspace_memberships").select("workspace_id");
    const wm2 = await client2.from("workspace_memberships").select("workspace_id");
    expect(wm1.data?.map((r) => r.workspace_id)).toEqual([ws1]);
    expect(wm2.data?.map((r) => r.workspace_id)).toEqual([ws2]);

    // Create a consultation in ws1 and verify client2 (same email!) cannot see it via PostgREST RLS
    const pat1 = randomUUID();
    expect(
      (await admin.from("patients").insert({ id: pat1, user_id: null, name: "Session 1 Only", is_demo: true, demo_workspace_id: ws1 })).error
    ).toBeNull();
    expect(
      (
        await admin.from("care_relationships").insert({
          patient_id: pat1,
          workspace_id: ws1,
          provider_id: sharedUserId,
          scope: "clinical",
          granted_by: sharedUserId,
        })
      ).error
    ).toBeNull();

    const c1 = await admin.rpc("create_consultation_atomic", {
      p_patient_id: pat1,
      p_doctor_id: sharedUserId,
      p_workspace_id: ws1,
      p_consultation_type: "general",
      p_chief_complaint: "Session 1 Private Fever",
      p_mode: "in-person",
      p_actor_id: sharedUserId,
      p_actor_role: "doctor",
      p_snapshot: { ...emptySnapshot(), chief_complaint: "Session 1 Private Fever" },
      p_audit_id: randomUUID(),
      p_audit_hash: "c".repeat(64),
      p_previous_hash: "0".repeat(64),
      p_started_at: new Date().toISOString(),
      p_idempotency_key: `same-acct-${randomUUID()}`,
    });
    expect(c1.error).toBeNull();
    const cid1 = c1.data.id as string;

    expect((await client1.from("consultations").select("id").eq("id", cid1)).data).toHaveLength(1);
    expect((await client2.from("consultations").select("id").eq("id", cid1)).data).toEqual([]);
    expect((await client2.from("patients").select("id").eq("id", pat1)).data).toEqual([]);

    // Retiring session 1 immediately revokes client1's PostgreSQL RLS access while leaving client2 active
    const ret1 = await admin.rpc("retire_demo_session", {
      p_session_id: p1.data.sessionId,
      p_owner_user_id: sharedUserId,
    });
    expect(ret1.data).toMatchObject({ retired: true });
    expect((await client1.from("users").select("id")).data).toEqual([]);
    expect((await client1.from("consultations").select("id").eq("id", cid1)).data).toEqual([]);
    expect((await client2.from("users").select("id")).data).toHaveLength(1);

    // Cleanup both
    await admin.rpc("cleanup_demo_session", { p_session_id: p1.data.sessionId, p_force: true });
    await admin.rpc("cleanup_demo_session", { p_session_id: p2.data.sessionId, p_force: true });
  });

  it("enforces baseline immutability, role match, admin non-clinical scope, and Storage isolation", async () => {
    // 1. Baseline patient immutability trigger
    const basePatId = randomUUID();
    expect(
      (await admin.from("patients").insert({ id: basePatId, user_id: null, name: "Baseline Immutable", is_demo: true, demo_workspace_id: null })).error
    ).toBeNull();
    const mutateBase = await admin.from("patients").update({ name: "Tampered" }).eq("id", basePatId);
    expect(mutateBase.error?.message).toContain("BASELINE_DEMO_IMMUTABLE");

    // 2. Role mismatch rejected
    const badRole = await admin.rpc("provision_demo_session", {
      p_owner_user_id: actorA.id,
      p_owner_auth_user_id: actorA.authId,
      p_role: "admin",
      p_session_token_hash: hashDemoToken("role-mismatch-" + randomUUID()),
    });
    expect(badRole.error?.message).toContain("DEMO_ROLE_MISMATCH");

    // 3. Same-account patient Storage isolation: Patient Session 1 uploads doc; Patient Session 2 cannot see it
    const pw = randomUUID() + randomUUID();
    const patUserId = randomUUID();
    const patEmail = `shared.patient.${randomUUID()}@cliniq.demo`;
    const patAuth = await admin.auth.admin.createUser({ email: patEmail, password: pw, email_confirm: true });
    expect(patAuth.error).toBeNull();
    const patAuthId = patAuth.data.user!.id;
    expect(
      (
        await admin.from("users").insert({
          id: patUserId,
          auth_user_id: patAuthId,
          email: patEmail,
          name: "Shared Demo Patient",
          role: "patient",
          is_active: true,
          is_demo: true,
        })
      ).error
    ).toBeNull();

    const pClient1 = createClient(cfg.API_URL, cfg.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const pClient2 = createClient(cfg.API_URL, cfg.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const [ps1, ps2] = await Promise.all([
      pClient1.auth.signInWithPassword({ email: patEmail, password: pw }),
      pClient2.auth.signInWithPassword({ email: patEmail, password: pw }),
    ]);

    const [pp1, pp2] = await Promise.all([
      admin.rpc("provision_demo_session", {
        p_owner_user_id: patUserId,
        p_owner_auth_user_id: patAuthId,
        p_role: "patient",
        p_session_token_hash: hashDemoToken("pat-s1-" + randomUUID()),
        p_ttl_minutes: 120,
        p_idle_minutes: 30,
        p_auth_session_id: extractAuthSessionId(ps1.data.session?.access_token),
      }),
      admin.rpc("provision_demo_session", {
        p_owner_user_id: patUserId,
        p_owner_auth_user_id: patAuthId,
        p_role: "patient",
        p_session_token_hash: hashDemoToken("pat-s2-" + randomUUID()),
        p_ttl_minutes: 120,
        p_idle_minutes: 30,
        p_auth_session_id: extractAuthSessionId(ps2.data.session?.access_token),
      }),
    ]);
    expect(pp1.error).toBeNull();
    expect(pp2.error).toBeNull();

    // Direct storage.objects listing/download is denied to authenticated demo users
    const storageList = await pClient1.storage.from("clinical-documents").list();
    expect(storageList.data ?? []).toEqual([]);

    // Document uploaded in Session 1 is invisible to Session 2
    const ownedPats1 = await pClient1.from("patients").select("id");
    expect(ownedPats1.data).toHaveLength(1);
    const clonedPat1 = ownedPats1.data![0].id as string;

    const docId = randomUUID();
    const verId = randomUUID();
    const objKey = `${docId}/${verId}`;
    expect(
      (
        await admin.from("documents").insert({
          id: docId,
          patient_id: clonedPat1,
          created_by: patUserId,
          title: "Session 1 Lab Report",
          status: "ready",
        })
      ).error
    ).toBeNull();
    expect(
      (
        await admin.from("document_versions").insert({
          id: verId,
          document_id: docId,
          version_no: 1,
          object_key: objKey,
          mime: "text/plain",
          byte_size: 16,
          sha256: "d".repeat(64),
        })
      ).error
    ).toBeNull();

    expect((await pClient1.from("documents").select("id").eq("id", docId)).data).toHaveLength(1);
    expect((await pClient2.from("documents").select("id").eq("id", docId)).data).toEqual([]);

    // Cleanup enqueues storage key in demo_storage_cleanup_queue
    const cleanP1 = await admin.rpc("cleanup_demo_session", { p_session_id: pp1.data.sessionId, p_force: true });
    expect(cleanP1.data).toMatchObject({ cleaned: true, storageQueued: 1 });
    await admin.rpc("cleanup_demo_session", { p_session_id: pp2.data.sessionId, p_force: true });
  });
});
