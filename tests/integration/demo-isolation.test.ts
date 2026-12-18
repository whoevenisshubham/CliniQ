import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { localConfiguration, sql } from "../../scripts/local-supabase.mjs";
import { hashDemoToken, extractAuthSessionId } from "@/lib/server/demo/session";
import { subscribeQueueWorkspace, broadcastQueueChange } from "@/lib/server/realtime/queue-broadcast";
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
  authSessionId: string;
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
let nonDemoAuthSid: string;
const createdAuthIds: string[] = [];

beforeAll(async () => {
  const pw = randomUUID() + randomUUID();
  const makeActor = async (tag: string): Promise<DemoActor> => {
    const id = randomUUID();
    const email = `demo.${tag}.${randomUUID()}@cliniq.demo`;
    const authRes = await admin.auth.admin.createUser({ email, password: pw, email_confirm: true });
    expect(authRes.error).toBeNull();
    const authId = authRes.data.user!.id;
    createdAuthIds.push(authId);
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
    const signIn = await client.auth.signInWithPassword({ email, password: pw });
    expect(signIn.error).toBeNull();
    const authSessionId = extractAuthSessionId(signIn.data.session?.access_token);
    expect(authSessionId).toBeTruthy();
    return {
      id,
      authId,
      authSessionId: authSessionId!,
      email,
      password: pw,
      client,
      tokenHash: hashDemoToken(`token-${tag}-${randomUUID()}`),
      sessionId: "",
      workspaceId: "",
    };
  };

  [actorA, actorB] = await Promise.all([makeActor("A"), makeActor("B")]);

  nonDemoId = randomUUID();
  const nonDemoEmail = `real.clinician.${randomUUID()}@hospital.example.org`;
  const ndAuth = await admin.auth.admin.createUser({ email: nonDemoEmail, password: pw, email_confirm: true });
  expect(ndAuth.error).toBeNull();
  nonDemoAuthId = ndAuth.data.user!.id;
  createdAuthIds.push(nonDemoAuthId);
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
  const ndSignIn = await nonDemoClient.auth.signInWithPassword({ email: nonDemoEmail, password: pw });
  expect(ndSignIn.error).toBeNull();
  nonDemoAuthSid = extractAuthSessionId(ndSignIn.data.session?.access_token)!;
});

describe("M7/M7.2 isolated demo session architecture", () => {
  it("enforces mandatory auth_session_id binding, blocks non-demo & direct client RPCs, and handles concurrent provisioning", async () => {
    // Missing / blank / unrelated auth_session_id must fail closed
    const nullSid = await admin.rpc("provision_demo_session", {
      p_owner_user_id: actorA.id,
      p_owner_auth_user_id: actorA.authId,
      p_role: "doctor",
      p_session_token_hash: actorA.tokenHash,
      p_auth_session_id: null,
    });
    expect(nullSid.error?.message).toContain("AUTH_SESSION_REQUIRED");

    const fakeSid = await admin.rpc("provision_demo_session", {
      p_owner_user_id: actorA.id,
      p_owner_auth_user_id: actorA.authId,
      p_role: "doctor",
      p_session_token_hash: actorA.tokenHash,
      p_auth_session_id: randomUUID(),
    });
    expect(fakeSid.error?.message).toContain("AUTH_SESSION_INVALID");

    const crossUserSid = await admin.rpc("provision_demo_session", {
      p_owner_user_id: actorA.id,
      p_owner_auth_user_id: actorA.authId,
      p_role: "doctor",
      p_session_token_hash: actorA.tokenHash,
      p_auth_session_id: actorB.authSessionId,
    });
    expect(crossUserSid.error?.message).toContain("AUTH_SESSION_INVALID");

    // Concurrent provisioning for the SAME (owner_user_id, auth_session_id) yields strictly 1 active session
    const [race1, race2] = await Promise.all([
      admin.rpc("provision_demo_session", {
        p_owner_user_id: actorA.id,
        p_owner_auth_user_id: actorA.authId,
        p_role: "doctor",
        p_session_token_hash: actorA.tokenHash,
        p_auth_session_id: actorA.authSessionId,
      }),
      admin.rpc("provision_demo_session", {
        p_owner_user_id: actorA.id,
        p_owner_auth_user_id: actorA.authId,
        p_role: "doctor",
        p_session_token_hash: actorA.tokenHash,
        p_auth_session_id: actorA.authSessionId,
      }),
    ]);
    expect(race1.error).toBeNull();
    expect(race2.error).toBeNull();

    const { data: activeA } = await admin
      .from("demo_sessions")
      .select("id,workspace_id,status")
      .eq("owner_user_id", actorA.id)
      .eq("auth_session_id", actorA.authSessionId)
      .eq("status", "active");
    expect(activeA).toHaveLength(1);
    actorA.sessionId = activeA![0].id;
    actorA.workspaceId = activeA![0].workspace_id;

    // Provision B independently
    const resB = await admin.rpc("provision_demo_session", {
      p_owner_user_id: actorB.id,
      p_owner_auth_user_id: actorB.authId,
      p_role: "doctor",
      p_session_token_hash: actorB.tokenHash,
      p_auth_session_id: actorB.authSessionId,
    });
    expect(resB.error).toBeNull();
    actorB.sessionId = resB.data.sessionId;
    actorB.workspaceId = resB.data.workspaceId;
    expect(actorA.workspaceId).not.toBe(actorB.workspaceId);

    // Non-demo user cannot be provisioned a demo session
    const nonDemoRes = await admin.rpc("provision_demo_session", {
      p_owner_user_id: nonDemoId,
      p_owner_auth_user_id: nonDemoAuthId,
      p_role: "doctor",
      p_session_token_hash: hashDemoToken("non-demo-attempt-1234567890"),
      p_auth_session_id: nonDemoAuthSid,
    });
    expect(nonDemoRes.error?.message).toContain("DEMO_ONLY_REQUIRED");

    // Direct client RPCs & demo_sessions table reads are denied (42501)
    expect((await actorA.client.from("demo_sessions").select("*")).error?.code).toBe("42501");
    expect(
      (await actorA.client.rpc("cleanup_demo_session", { p_session_id: actorB.sessionId })).error?.code
    ).toBe("42501");
  });

  it("enforces strict cross-session isolation across queue, consultations, drafts, and billing", async () => {
    const patA = randomUUID();
    expect(
      (await admin.from("patients").insert({ id: patA, user_id: null, name: "Visitor A Patient", is_demo: true, demo_workspace_id: actorA.workspaceId })).error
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

    expect((await actorB.client.from("patients").select("id").eq("id", patA)).data).toEqual([]);
    const qDenied = await actorB.client.from("patient_queue").select("id").eq("id", qA);
    expect(qDenied.error?.code).toBe("42501");
    expect((await actorB.client.from("consultations").select("id").eq("id", cidA)).data).toEqual([]);
    expect((await actorB.client.from("clinical_drafts").select("consultation_id").eq("consultation_id", cidA)).data).toEqual([]);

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

  it("enforces atomic rotate_demo_session guards (including >5m active consultations & outcome_unknown speech)", async () => {
    // Set the consultation from previous test to started_at = 2 hours ago (still status='active')
    sql(`update public.consultations set started_at = now() - interval '2 hours' where workspace_id = '${actorA.workspaceId}' and status = 'active'`);

    const rotBlockedConsult = await admin.rpc("rotate_demo_session", {
      p_current_session_id: actorA.sessionId,
      p_owner_user_id: actorA.id,
      p_owner_auth_user_id: actorA.authId,
      p_token_hash: actorA.tokenHash,
      p_auth_session_id: actorA.authSessionId,
      p_new_token_hash: hashDemoToken("rot-new-1-" + randomUUID()),
    });
    expect(rotBlockedConsult.error).toBeNull();
    expect(rotBlockedConsult.data).toMatchObject({ rotated: false, conflict: true, reason: "ACTIVE_CONSULTATION" });

    // Complete the consultation, then insert an outcome_unknown speech operation
    const { data: cRow } = await admin.from("consultations").select("id").eq("workspace_id", actorA.workspaceId).limit(1).single();
    sql(`update public.consultations set status = 'completed' where id = '${cRow!.id}'`);
    sql(`insert into public.speech_operations(actor_id, consultation_id, operation_key, request, segment_id, sequence, expected_revision, audio_sha256, duration_ms, byte_count, status) values ('${actorA.id}', '${cRow!.id}', '${randomUUID()}', '{}'::jsonb, '${randomUUID()}', 0, 0, '${"a".repeat(64)}', 1000, 128, 'outcome_unknown')`);

    const rotBlockedSpeech = await admin.rpc("rotate_demo_session", {
      p_current_session_id: actorA.sessionId,
      p_owner_user_id: actorA.id,
      p_owner_auth_user_id: actorA.authId,
      p_token_hash: actorA.tokenHash,
      p_auth_session_id: actorA.authSessionId,
      p_new_token_hash: hashDemoToken("rot-new-2-" + randomUUID()),
    });
    expect(rotBlockedSpeech.data).toMatchObject({ rotated: false, conflict: true, reason: "ACTIVE_SPEECH_OPERATION" });

    // Reconcile speech to 'saved' and perform atomic rotation
    sql(`update public.speech_operations set status = 'saved' where consultation_id = '${cRow!.id}'`);
    const newTokHash = hashDemoToken("rot-new-3-" + randomUUID());
    const rotOk = await admin.rpc("rotate_demo_session", {
      p_current_session_id: actorA.sessionId,
      p_owner_user_id: actorA.id,
      p_owner_auth_user_id: actorA.authId,
      p_token_hash: actorA.tokenHash,
      p_auth_session_id: actorA.authSessionId,
      p_new_token_hash: newTokHash,
    });
    expect(rotOk.error).toBeNull();
    expect(rotOk.data).toMatchObject({ rotated: true, conflict: false, previousSessionId: actorA.sessionId });
    expect(rotOk.data.workspaceId).not.toBe(actorA.workspaceId);

    // Reusing old cookie token after rotation fails
    const oldTouch = await admin.rpc("touch_demo_session", {
      p_session_id: actorA.sessionId,
      p_owner_user_id: actorA.id,
      p_token_hash: actorA.tokenHash,
      p_auth_session_id: actorA.authSessionId,
    });
    expect(oldTouch.data).toMatchObject({ valid: false, reason: "SESSION_INACTIVE" });

    // Update actorA references to rotated session and verify cleanup of expired sessions
    actorA.sessionId = rotOk.data.sessionId;
    actorA.workspaceId = rotOk.data.workspaceId;
    actorA.tokenHash = newTokHash;
  });

  it("isolates two concurrent sessions on the EXACT SAME @cliniq.demo account and denies old JWT after retirement", async () => {
    const pw = randomUUID() + randomUUID();
    const sharedUserId = randomUUID();
    const sharedEmail = `shared.dr.${randomUUID()}@cliniq.demo`;
    const authCreate = await admin.auth.admin.createUser({ email: sharedEmail, password: pw, email_confirm: true });
    expect(authCreate.error).toBeNull();
    const sharedAuthId = authCreate.data.user!.id;
    createdAuthIds.push(sharedAuthId);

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

    const client1 = createClient(cfg.API_URL, cfg.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const client2 = createClient(cfg.API_URL, cfg.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const [s1, s2] = await Promise.all([
      client1.auth.signInWithPassword({ email: sharedEmail, password: pw }),
      client2.auth.signInWithPassword({ email: sharedEmail, password: pw }),
    ]);
    const authSid1 = extractAuthSessionId(s1.data.session?.access_token)!;
    const authSid2 = extractAuthSessionId(s2.data.session?.access_token)!;
    expect(authSid1).not.toBe(authSid2);

    // Fail closed before provisioning
    expect((await client1.from("users").select("id")).data).toEqual([]);

    const tok1 = hashDemoToken("same-1-" + randomUUID());
    const tok2 = hashDemoToken("same-2-" + randomUUID());
    const [p1, p2] = await Promise.all([
      admin.rpc("provision_demo_session", {
        p_owner_user_id: sharedUserId,
        p_owner_auth_user_id: sharedAuthId,
        p_role: "doctor",
        p_session_token_hash: tok1,
        p_auth_session_id: authSid1,
      }),
      admin.rpc("provision_demo_session", {
        p_owner_user_id: sharedUserId,
        p_owner_auth_user_id: sharedAuthId,
        p_role: "doctor",
        p_session_token_hash: tok2,
        p_auth_session_id: authSid2,
      }),
    ]);
    const ws1 = p1.data.workspaceId as string;
    const ws2 = p2.data.workspaceId as string;
    expect(ws1).not.toBe(ws2);

    // Copied cookie from session 1 presented with authSid2 must be rejected
    const crossTouch = await admin.rpc("touch_demo_session", {
      p_session_id: p1.data.sessionId,
      p_owner_user_id: sharedUserId,
      p_token_hash: tok1,
      p_auth_session_id: authSid2,
    });
    expect(crossTouch.data).toMatchObject({ valid: false, reason: "OWNERSHIP_MISMATCH" });

    // Copied cookie from session 1 cannot retire session 1 using authSid2
    const crossRetire = await admin.rpc("retire_demo_session", {
      p_session_id: p1.data.sessionId,
      p_owner_user_id: sharedUserId,
      p_token_hash: tok1,
      p_auth_session_id: authSid2,
    });
    expect(crossRetire.data).toMatchObject({ retired: false, reason: "OWNERSHIP_MISMATCH" });

    // Retiring session 1 with matching authSid1 immediately revokes client1 RLS while leaving client2 active
    const ret1 = await admin.rpc("retire_demo_session", {
      p_session_id: p1.data.sessionId,
      p_owner_user_id: sharedUserId,
      p_token_hash: tok1,
      p_auth_session_id: authSid1,
    });
    expect(ret1.data).toMatchObject({ retired: true });
    expect((await client1.from("users").select("id")).data).toEqual([]);
    expect((await client1.from("workspace_memberships").select("workspace_id")).data).toEqual([]);
    expect((await client2.from("users").select("id")).data).toHaveLength(1);
  });

  it("enforces truthful cleanup_pending lifecycle, concurrent SKIP LOCKED Storage claims, and receptionist graph integrity", async () => {
    // 1. Receptionist provisioning must NOT assign an unrelated global doctor
    const pw = randomUUID() + randomUUID();
    const recId = randomUUID();
    const recEmail = `rec.${randomUUID()}@cliniq.demo`;
    const recAuth = await admin.auth.admin.createUser({ email: recEmail, password: pw, email_confirm: true });
    createdAuthIds.push(recAuth.data.user!.id);
    expect(
      (await admin.from("users").insert({ id: recId, auth_user_id: recAuth.data.user!.id, email: recEmail, name: "Demo Receptionist", role: "receptionist", is_active: true, is_demo: true })).error
    ).toBeNull();
    const recClient = createClient(cfg.API_URL, cfg.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const recSign = await recClient.auth.signInWithPassword({ email: recEmail, password: pw });
    const recSid = extractAuthSessionId(recSign.data.session?.access_token)!;
    const recProv = await admin.rpc("provision_demo_session", {
      p_owner_user_id: recId,
      p_owner_auth_user_id: recAuth.data.user!.id,
      p_role: "receptionist",
      p_session_token_hash: hashDemoToken("rec-" + randomUUID()),
      p_auth_session_id: recSid,
    });
    expect(recProv.error).toBeNull();
    const { data: recQueue } = await admin.from("patient_queue").select("doctor_id").eq("workspace_id", recProv.data.workspaceId);
    if (recQueue && recQueue.length > 0) {
      expect(recQueue[0].doctor_id).toBeNull();
    }

    // 2. Patient session + Storage cleanup_pending -> SKIP LOCKED claim -> cleaned
    const patUserId = randomUUID();
    const patEmail = `shared.patient.${randomUUID()}@cliniq.demo`;
    const patAuth = await admin.auth.admin.createUser({ email: patEmail, password: pw, email_confirm: true });
    createdAuthIds.push(patAuth.data.user!.id);
    expect(
      (await admin.from("users").insert({ id: patUserId, auth_user_id: patAuth.data.user!.id, email: patEmail, name: "Shared Demo Patient", role: "patient", is_active: true, is_demo: true })).error
    ).toBeNull();
    const pClient = createClient(cfg.API_URL, cfg.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const ps = await pClient.auth.signInWithPassword({ email: patEmail, password: pw });
    const patAuthSid = extractAuthSessionId(ps.data.session?.access_token)!;
    const patTok = hashDemoToken("pat-" + randomUUID());
    const pp = await admin.rpc("provision_demo_session", {
      p_owner_user_id: patUserId,
      p_owner_auth_user_id: patAuth.data.user!.id,
      p_role: "patient",
      p_session_token_hash: patTok,
      p_auth_session_id: patAuthSid,
    });
    expect(pp.error).toBeNull();
    const clonedPatId = pp.data.patientId as string;
    expect(clonedPatId).toBeTruthy();

    const docId = randomUUID();
    const verId = randomUUID();
    expect((await admin.from("documents").insert({ id: docId, patient_id: clonedPatId, created_by: patUserId, title: "Demo Report", status: "ready" })).error).toBeNull();
    expect((await admin.from("document_versions").insert({ id: verId, document_id: docId, version_no: 1, object_key: `${docId}/${verId}`, mime: "text/plain", byte_size: 16, sha256: "d".repeat(64) })).error).toBeNull();

    // Expire and run cleanup -> must transition to cleanup_pending (NOT cleaned!) while Storage item is pending
    sql(`update public.demo_sessions set expires_at = now() - interval '1 minute' where id = '${pp.data.sessionId}'`);
    const cleanPending = await admin.rpc("cleanup_demo_session", { p_session_id: pp.data.sessionId });
    expect(cleanPending.error).toBeNull();
    expect(cleanPending.data).toMatchObject({ cleaned: false, status: "cleanup_pending", storageQueued: 1 });

    // Concurrent SKIP LOCKED claim by two workers: only ONE worker receives the item
    const [w1, w2] = await Promise.all([
      admin.rpc("claim_demo_storage_cleanup", { p_worker_id: "worker-1", p_limit: 10 }),
      admin.rpc("claim_demo_storage_cleanup", { p_worker_id: "worker-2", p_limit: 10 }),
    ]);
    const claimedAll = [...(w1.data ?? []), ...(w2.data ?? [])].filter((r: { session_id: string }) => r.session_id === pp.data.sessionId);
    expect(claimedAll).toHaveLength(1);

    // Complete storage deletion -> parent demo_sessions transitions to cleaned
    const done = await admin.rpc("complete_demo_storage_cleanup", {
      p_id: claimedAll[0].id,
      p_claim_token: claimedAll[0].claim_token,
      p_outcome: "deleted",
      p_error_code: null,
    });
    expect(done.data).toMatchObject({ updated: true, pending: 0, failed: 0 });
    const { data: finalSession } = await admin.from("demo_sessions").select("status").eq("id", pp.data.sessionId).single();
    expect(finalSession?.status).toBe("cleaned");
  });

  it("enforces M8 private Realtime topic authorization, SSE non-PHI isolation, and Storage outbox recovery", async () => {
    // 1. SSE in-process bus delivers non-PHI payload strictly to matching workspace
    const receivedA: unknown[] = [];
    const receivedB: unknown[] = [];
    const unsubA = subscribeQueueWorkspace(actorA.workspaceId, (e) => receivedA.push(e));
    const unsubB = subscribeQueueWorkspace(actorB.workspaceId, (e) => receivedB.push(e));
    await broadcastQueueChange(actorA.workspaceId, { type: "queue_updated", queueId: randomUUID(), status: "waiting" });
    unsubA();
    unsubB();
    expect(receivedA).toHaveLength(1);
    expect(receivedB).toHaveLength(0);
    const serialized = JSON.stringify(receivedA[0]);
    expect(serialized).not.toContain("patient_name");
    expect(serialized).not.toContain("diagnosis");

    // 2. Verify private.can_subscribe_clinic_queue & realtime.messages RLS in PostgreSQL
    expect(sql("select private.can_subscribe_clinic_queue('clinic-queue:not-a-uuid')")).toBe("f");
    // Verify authorized vs cross-session evaluation of private.can_subscribe_clinic_queue under authenticated JWT claims
    const jwtA = JSON.stringify({ sub: actorA.authId, session_id: actorA.authSessionId, role: "authenticated" });
    const jwtB = JSON.stringify({ sub: actorB.authId, session_id: actorB.authSessionId, role: "authenticated" });
    expect(
      sql(`BEGIN; SET LOCAL ROLE authenticated; SELECT private.can_subscribe_clinic_queue('clinic-queue:${actorA.workspaceId}') FROM (SELECT set_config('request.jwt.claims', '${jwtA}', true)) s; ROLLBACK;`)
    ).toBe("t");
    expect(
      sql(`BEGIN; SET LOCAL ROLE authenticated; SELECT private.can_subscribe_clinic_queue('clinic-queue:${actorA.workspaceId}') FROM (SELECT set_config('request.jwt.claims', '${jwtB}', true)) s; ROLLBACK;`)
    ).toBe("f");

    const hasRealtimeMessages = sql("select to_regclass('realtime.messages') is not null") === "t";
    if (hasRealtimeMessages) {
      expect(
        sql("select count(*) from pg_policies where schemaname='realtime' and tablename='messages' and policyname='clinic_queue_private_read'")
      ).toBe("1");

      // 3. Live private Realtime channel subscription isolation between actorA and actorB
      const chA = actorA.client.channel(`clinic-queue:${actorA.workspaceId}`, { config: { private: true } });
      const chCross = actorB.client.channel(`clinic-queue:${actorA.workspaceId}`, { config: { private: true } });

      const subA = await new Promise<string>((resolve) => {
        const timer = setTimeout(() => resolve("TIMED_OUT"), 5000);
        chA.subscribe((status) => {
          if (status === "SUBSCRIBED" || status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            clearTimeout(timer);
            resolve(status);
          }
        });
      });
      const subCross = await new Promise<string>((resolve) => {
        const timer = setTimeout(() => resolve("TIMED_OUT"), 5000);
        chCross.subscribe((status) => {
          if (status === "SUBSCRIBED" || status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            clearTimeout(timer);
            resolve(status);
          }
        });
      });
      expect(subA).toBe("SUBSCRIBED");
      expect(subCross).not.toBe("SUBSCRIBED");
      await actorA.client.removeChannel(chA);
      await actorB.client.removeChannel(chCross);
    }

    // 4. Storage outbox 3-failure -> cleanup_failed -> operator requeue_failed_demo_storage_cleanup -> cleaned
    const pw = randomUUID() + randomUUID();
    const uId = randomUUID();
    const uEmail = `demo.retry.${randomUUID()}@cliniq.demo`;
    const uAuth = await admin.auth.admin.createUser({ email: uEmail, password: pw, email_confirm: true });
    createdAuthIds.push(uAuth.data.user!.id);
    expect((await admin.from("users").insert({ id: uId, auth_user_id: uAuth.data.user!.id, email: uEmail, name: "Retry Patient", role: "patient", is_active: true, is_demo: true })).error).toBeNull();
    const uClient = createClient(cfg.API_URL, cfg.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const uSign = await uClient.auth.signInWithPassword({ email: uEmail, password: pw });
    const uSid = extractAuthSessionId(uSign.data.session?.access_token)!;
    const prov = await admin.rpc("provision_demo_session", {
      p_owner_user_id: uId,
      p_owner_auth_user_id: uAuth.data.user!.id,
      p_role: "patient",
      p_session_token_hash: hashDemoToken("retry-" + randomUUID()),
      p_auth_session_id: uSid,
    });
    const patId = prov.data.patientId as string;
    const dId = randomUUID();
    const vId = randomUUID();
    expect((await admin.from("documents").insert({ id: dId, patient_id: patId, created_by: uId, title: "Retry Report", status: "ready" })).error).toBeNull();
    expect((await admin.from("document_versions").insert({ id: vId, document_id: dId, version_no: 1, object_key: `${dId}/${vId}`, mime: "text/plain", byte_size: 16, sha256: "e".repeat(64) })).error).toBeNull();

    sql(`update public.demo_sessions set expires_at = now() - interval '1 minute' where id = '${prov.data.sessionId}'`);
    await admin.rpc("cleanup_demo_session", { p_session_id: prov.data.sessionId });

    for (let attempt = 1; attempt <= 3; attempt++) {
      sql(`update public.demo_storage_cleanup_queue set next_retry_at = now() - interval '1 second' where session_id = '${prov.data.sessionId}'`);
      const claimed = await admin.rpc("claim_demo_storage_cleanup", { p_worker_id: "test-w", p_limit: 10 });
      const row = (claimed.data ?? []).find((r: { session_id: string }) => r.session_id === prov.data.sessionId);
      expect(row).toBeTruthy();
      await admin.rpc("complete_demo_storage_cleanup", {
        p_id: row.id,
        p_claim_token: row.claim_token,
        p_outcome: "failed",
        p_error_code: "STORAGE_REMOVE_ERROR",
      });
    }

    const { data: failedSess } = await admin.from("demo_sessions").select("status").eq("id", prov.data.sessionId).single();
    expect(failedSess?.status).toBe("cleanup_failed");

    // Stale claim_token must be rejected
    const staleClaim = await admin.rpc("complete_demo_storage_cleanup", {
      p_id: (await admin.from("demo_storage_cleanup_queue").select("id").eq("session_id", prov.data.sessionId).single()).data!.id,
      p_claim_token: randomUUID(),
      p_outcome: "deleted",
      p_error_code: null,
    });
    expect(staleClaim.data).toMatchObject({ updated: false, reason: "STALE_CLAIM" });

    const { data: failedItem } = await admin.from("demo_storage_cleanup_queue").select("id,error_code").eq("session_id", prov.data.sessionId).single();
    expect(failedItem?.error_code).toBe("STORAGE_REMOVE_ERROR");

    const reqRes = await admin.rpc("requeue_failed_demo_storage_cleanup", {
      p_item_ids: [failedItem!.id],
      p_recovery_reason: "OPERATOR_RETRY",
      p_operator_source: "cli",
    });
    expect(reqRes.data).toMatchObject({ requeued: 1, skipped: 0 });

    // Original error_code must be preserved and operator audit row created
    const { data: afterReqItem } = await admin.from("demo_storage_cleanup_queue").select("error_code,status").eq("id", failedItem!.id).single();
    expect(afterReqItem).toMatchObject({ error_code: "STORAGE_REMOVE_ERROR", status: "pending" });
    const { data: auditRow } = await admin.from("demo_cleanup_operator_audit").select("prior_status,new_status,recovery_reason,operator_source").eq("item_id", failedItem!.id).single();
    expect(auditRow).toMatchObject({ prior_status: "failed", new_status: "pending", recovery_reason: "OPERATOR_RETRY", operator_source: "cli" });

    // M8.2: demo_cleanup_operator_audit MUST be immutable (reject UPDATE, DELETE, TRUNCATE, and parent CASCADE delete)
    const auditUpd = await admin.from("demo_cleanup_operator_audit").update({ operator_source: "tampered" }).eq("item_id", failedItem!.id);
    expect(auditUpd.error).not.toBeNull();
    const auditDel = await admin.from("demo_cleanup_operator_audit").delete().eq("item_id", failedItem!.id);
    expect(auditDel.error).not.toBeNull();
    expect(() => sql("TRUNCATE public.demo_cleanup_operator_audit;")).toThrow();
    expect(() => sql(`DELETE FROM public.demo_storage_cleanup_queue WHERE id = '${failedItem!.id}';`)).toThrow();
    expect(() => sql(`DELETE FROM public.demo_sessions WHERE id = '${prov.data.sessionId}';`)).toThrow();

    const claimedOk = await admin.rpc("claim_demo_storage_cleanup", { p_worker_id: "test-w2", p_limit: 10 });
    const rowOk = (claimedOk.data ?? []).find((r: { session_id: string }) => r.session_id === prov.data.sessionId);
    expect(rowOk).toBeTruthy();
    await admin.rpc("complete_demo_storage_cleanup", {
      p_id: rowOk.id,
      p_claim_token: rowOk.claim_token,
      p_outcome: "deleted",
      p_error_code: null,
    });
    const { data: recoveredSess } = await admin.from("demo_sessions").select("status").eq("id", prov.data.sessionId).single();
    expect(recoveredSess?.status).toBe("cleaned");
  });

  it("enforces M8.2 multi-object Storage outbox pending barrier until all items delete", async () => {
    const pw = randomUUID() + randomUUID();
    const uId = randomUUID();
    const uEmail = `demo.multi.${randomUUID()}@cliniq.demo`;
    const uAuth = await admin.auth.admin.createUser({ email: uEmail, password: pw, email_confirm: true });
    createdAuthIds.push(uAuth.data.user!.id);
    expect((await admin.from("users").insert({ id: uId, auth_user_id: uAuth.data.user!.id, email: uEmail, name: "Multi Object Patient", role: "patient", is_active: true, is_demo: true })).error).toBeNull();
    const uClient = createClient(cfg.API_URL, cfg.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const uSign = await uClient.auth.signInWithPassword({ email: uEmail, password: pw });
    const uSid = extractAuthSessionId(uSign.data.session?.access_token)!;
    const prov = await admin.rpc("provision_demo_session", {
      p_owner_user_id: uId,
      p_owner_auth_user_id: uAuth.data.user!.id,
      p_role: "patient",
      p_session_token_hash: hashDemoToken("multi-" + randomUUID()),
      p_auth_session_id: uSid,
    });
    const patId = prov.data.patientId as string;
    const dId = randomUUID();
    const vId1 = randomUUID();
    const vId2 = randomUUID();
    expect((await admin.from("documents").insert({ id: dId, patient_id: patId, created_by: uId, title: "Multi Doc", status: "ready" })).error).toBeNull();
    expect((await admin.from("document_versions").insert([
      { id: vId1, document_id: dId, version_no: 1, object_key: `${dId}/${vId1}`, mime: "text/plain", byte_size: 16, sha256: "f".repeat(64) },
      { id: vId2, document_id: dId, version_no: 2, object_key: `${dId}/${vId2}`, mime: "text/plain", byte_size: 16, sha256: "a".repeat(64) },
    ])).error).toBeNull();

    sql(`update public.demo_sessions set expires_at = now() - interval '1 minute' where id = '${prov.data.sessionId}'`);
    const prep = await admin.rpc("cleanup_demo_session", { p_session_id: prov.data.sessionId });
    expect(prep.data).toMatchObject({ cleaned: false, status: "cleanup_pending", storageQueued: 2 });

    const cRes = await admin.rpc("claim_demo_storage_cleanup", { p_worker_id: "multi-w", p_limit: 25 });
    const items = (cRes.data ?? []).filter((r: { session_id: string }) => r.session_id === prov.data.sessionId);
    expect(items).toHaveLength(2);

    // Delete 1st object -> session MUST remain cleanup_pending!
    const ack1 = await admin.rpc("complete_demo_storage_cleanup", {
      p_id: items[0].id,
      p_claim_token: items[0].claim_token,
      p_outcome: "deleted",
      p_error_code: null,
    });
    expect(ack1.data).toMatchObject({ updated: true, pending: 1 });
    expect((await admin.from("demo_sessions").select("status").eq("id", prov.data.sessionId).single()).data?.status).toBe("cleanup_pending");

    // Delete 2nd object -> session now transitions to cleaned!
    const ack2 = await admin.rpc("complete_demo_storage_cleanup", {
      p_id: items[1].id,
      p_claim_token: items[1].claim_token,
      p_outcome: "deleted",
      p_error_code: null,
    });
    expect(ack2.data).toMatchObject({ updated: true, pending: 0 });
    expect((await admin.from("demo_sessions").select("status").eq("id", prov.data.sessionId).single()).data?.status).toBe("cleaned");
  });

  it("verifies M8.3 strict provision_demo_session & retire_demo_session SQL contracts (doctor, patient, mismatches & revocation)", async () => {
    const pw = randomUUID() + randomUUID();
    const docId = randomUUID();
    const patUserId = randomUUID();
    const docEmail = `demo.m83doc.${randomUUID()}@cliniq.demo`;
    const patEmail = `demo.m83pat.${randomUUID()}@cliniq.demo`;

    const [docAuth, patAuth] = await Promise.all([
      admin.auth.admin.createUser({ email: docEmail, password: pw, email_confirm: true }),
      admin.auth.admin.createUser({ email: patEmail, password: pw, email_confirm: true }),
    ]);
    createdAuthIds.push(docAuth.data.user!.id, patAuth.data.user!.id);

    expect(
      (
        await admin.from("users").insert([
          { id: docId, auth_user_id: docAuth.data.user!.id, email: docEmail, name: "M83 Doctor", role: "doctor", is_active: true, is_demo: true },
          { id: patUserId, auth_user_id: patAuth.data.user!.id, email: patEmail, name: "M83 Patient", role: "patient", is_active: true, is_demo: true },
        ])
      ).error
    ).toBeNull();

    const docClient = createClient(cfg.API_URL, cfg.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const patClient = createClient(cfg.API_URL, cfg.ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    const [dSign, pSign] = await Promise.all([
      docClient.auth.signInWithPassword({ email: docEmail, password: pw }),
      patClient.auth.signInWithPassword({ email: patEmail, password: pw }),
    ]);
    const docAuthSid = extractAuthSessionId(dSign.data.session?.access_token)!;
    const patAuthSid = extractAuthSessionId(pSign.data.session?.access_token)!;

    const docTokHash = hashDemoToken("m83-doc-" + randomUUID());
    const patTokHash = hashDemoToken("m83-pat-" + randomUUID());

    // 1. Provision doctor with exact strict M7.2 contract
    const docProv = await admin.rpc("provision_demo_session", {
      p_owner_user_id: docId,
      p_owner_auth_user_id: docAuth.data.user!.id,
      p_role: "doctor",
      p_session_token_hash: docTokHash,
      p_ttl_minutes: 15,
      p_idle_minutes: 15,
      p_auth_session_id: docAuthSid,
    });
    expect(docProv.error).toBeNull();
    expect(docProv.data.sessionId).toBeTruthy();
    expect(docProv.data.workspaceId).toBeTruthy();

    // 2. Provision patient with exact strict M7.2 contract
    const patProv = await admin.rpc("provision_demo_session", {
      p_owner_user_id: patUserId,
      p_owner_auth_user_id: patAuth.data.user!.id,
      p_role: "patient",
      p_session_token_hash: patTokHash,
      p_ttl_minutes: 15,
      p_idle_minutes: 15,
      p_auth_session_id: patAuthSid,
    });
    expect(patProv.error).toBeNull();
    expect(patProv.data.patientId).toBeTruthy();

    // 3. Wrong token hash MUST fail retirement with OWNERSHIP_MISMATCH
    const badTokRetire = await admin.rpc("retire_demo_session", {
      p_session_id: docProv.data.sessionId,
      p_owner_user_id: docId,
      p_token_hash: hashDemoToken("wrong-token"),
      p_auth_session_id: docAuthSid,
    });
    expect(badTokRetire.data).toMatchObject({ retired: false, reason: "OWNERSHIP_MISMATCH" });

    // 4. Wrong auth_session_id MUST fail retirement with OWNERSHIP_MISMATCH
    const badAuthSidRetire = await admin.rpc("retire_demo_session", {
      p_session_id: docProv.data.sessionId,
      p_owner_user_id: docId,
      p_token_hash: docTokHash,
      p_auth_session_id: randomUUID(),
    });
    expect(badAuthSidRetire.data).toMatchObject({ retired: false, reason: "OWNERSHIP_MISMATCH" });

    // 5. Correct parameters retire doctor & patient cleanly and revoke workspace access
    const docRetire = await admin.rpc("retire_demo_session", {
      p_session_id: docProv.data.sessionId,
      p_owner_user_id: docId,
      p_token_hash: docTokHash,
      p_auth_session_id: docAuthSid,
    });
    expect(docRetire.error).toBeNull();
    expect(docRetire.data).toMatchObject({ retired: true });

    const patRetire = await admin.rpc("retire_demo_session", {
      p_session_id: patProv.data.sessionId,
      p_owner_user_id: patUserId,
      p_token_hash: patTokHash,
      p_auth_session_id: patAuthSid,
    });
    expect(patRetire.error).toBeNull();
    expect(patRetire.data).toMatchObject({ retired: true });

    expect((await docClient.from("workspace_memberships").select("workspace_id")).data).toEqual([]);
    expect((await docClient.from("users").select("id")).data).toEqual([]);
    expect((await patClient.from("users").select("id")).data).toEqual([]);
  });
});

afterAll(async () => {
  // Remove test-local synthetic demo sandboxes & auth users so subsequent `setup:demo:local` stays within caps,
  // while respecting M8.2 ON DELETE RESTRICT on public.demo_cleanup_operator_audit.
  sql(`
    WITH target_ws AS (
      SELECT ds.workspace_id
        FROM public.demo_sessions ds
        JOIN public.users u ON u.id = ds.owner_user_id
       WHERE u.email LIKE 'demo.%@cliniq.demo'
          OR u.email LIKE 'shared.%@cliniq.demo'
          OR u.email LIKE 'rec.%@cliniq.demo'
    )
    DELETE FROM public.patient_queue WHERE workspace_id IN (SELECT workspace_id FROM target_ws);
    WITH target_ws AS (
      SELECT ds.workspace_id
        FROM public.demo_sessions ds
        JOIN public.users u ON u.id = ds.owner_user_id
       WHERE u.email LIKE 'demo.%@cliniq.demo'
          OR u.email LIKE 'shared.%@cliniq.demo'
          OR u.email LIKE 'rec.%@cliniq.demo'
    )
    DELETE FROM public.care_relationships WHERE workspace_id IN (SELECT workspace_id FROM target_ws);
    WITH target_ws AS (
      SELECT ds.workspace_id
        FROM public.demo_sessions ds
        JOIN public.users u ON u.id = ds.owner_user_id
       WHERE u.email LIKE 'demo.%@cliniq.demo'
          OR u.email LIKE 'shared.%@cliniq.demo'
          OR u.email LIKE 'rec.%@cliniq.demo'
    )
    DELETE FROM public.workspace_memberships WHERE workspace_id IN (SELECT workspace_id FROM target_ws);
    DELETE FROM public.demo_sessions
     WHERE id NOT IN (SELECT session_id FROM public.demo_cleanup_operator_audit)
       AND owner_user_id IN (
         SELECT id FROM public.users
          WHERE email LIKE 'demo.%@cliniq.demo'
             OR email LIKE 'shared.%@cliniq.demo'
             OR email LIKE 'rec.%@cliniq.demo'
       );
    DELETE FROM public.workspaces
     WHERE is_demo = true
       AND name LIKE 'Demo Sandbox%'
       AND id NOT IN (SELECT workspace_id FROM public.demo_sessions)
       AND id NOT IN (SELECT workspace_id FROM public.demo_cleanup_operator_audit)
       AND id NOT IN (SELECT workspace_id FROM public.consultations WHERE workspace_id IS NOT NULL)
       AND id NOT IN (SELECT demo_workspace_id FROM public.patients WHERE demo_workspace_id IS NOT NULL);
    UPDATE public.users
       SET auth_user_id = NULL
     WHERE email LIKE 'demo.%@cliniq.demo'
        OR email LIKE 'shared.%@cliniq.demo'
        OR email LIKE 'rec.%@cliniq.demo'
        OR email LIKE 'real.clinician.%@hospital.example.org';
  `);
  await Promise.allSettled(createdAuthIds.map((id) => admin.auth.admin.deleteUser(id)));
});
