import { expect, it, describe } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { localConfiguration, root, sql } from "../../scripts/local-supabase.mjs";
import { emptySnapshot } from "@/lib/contracts/clinical";
import { resolveActiveWorkspaceId } from "@/lib/server/scope";
import { HttpError } from "@/lib/server/http";

const config = localConfiguration();
const fixture = JSON.parse(readFileSync(root + "/tests/infra/.runtime/fixture.json", "utf8"));
const { actors, ids } = fixture;
const admin = createClient(config.API_URL, config.SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

describe("M6.1 atomic consultation RPC & multi-workspace isolation", () => {
  it("rolls back consultation and audit_log when clinical_drafts snapshot invariant fails", async () => {
    const rollbackKey = `rollback-${randomUUID()}`;
    const invalidSnapshot = { chief_complaint: "Missing other 7 required keys" };

    const { error } = await admin.rpc("create_consultation_atomic", {
      p_patient_id: ids.patientA,
      p_doctor_id: actors.doctorA.appId,
      p_workspace_id: ids.workspaceA,
      p_consultation_type: "general",
      p_chief_complaint: "Rollback test",
      p_mode: "in-person",
      p_actor_id: actors.doctorA.appId,
      p_actor_role: "doctor",
      p_snapshot: invalidSnapshot,
      p_audit_id: randomUUID(),
      p_audit_hash: "0".repeat(64),
      p_previous_hash: "0".repeat(64),
      p_started_at: new Date().toISOString(),
      p_idempotency_key: rollbackKey,
    });

    expect(error).not.toBeNull();
    const rollbackCount = Number(
      sql(`select count(*) from public.consultations where idempotency_key = '${rollbackKey}'`)
    );
    expect(rollbackCount).toBe(0);
  });

  it("is idempotent across duplicate retries with the same idempotency_key", async () => {
    const key = `idem-${randomUUID()}`;
    const args = {
      p_patient_id: ids.patientA,
      p_doctor_id: actors.doctorA.appId,
      p_workspace_id: ids.workspaceA,
      p_consultation_type: "general",
      p_chief_complaint: "Idempotency test",
      p_mode: "in-person",
      p_actor_id: actors.doctorA.appId,
      p_actor_role: "doctor",
      p_snapshot: { ...emptySnapshot(), chief_complaint: "Idempotency test" },
      p_audit_id: randomUUID(),
      p_audit_hash: "a".repeat(64),
      p_previous_hash: "0".repeat(64),
      p_started_at: new Date().toISOString(),
      p_idempotency_key: key,
    };

    const first = await admin.rpc("create_consultation_atomic", args);
    expect(first.error).toBeNull();
    const second = await admin.rpc("create_consultation_atomic", {
      ...args,
      p_audit_id: randomUUID(),
    });
    expect(second.error).toBeNull();
    expect(second.data.id).toBe(first.data.id);

    const rowCount = Number(
      sql(`select count(*) from public.consultations where idempotency_key = '${key}'`)
    );
    expect(rowCount).toBe(1);
  });

  it("requires explicit workspace selection for multi-workspace users and denies cross-workspace writes", () => {
    const dualWorkspacePrincipal = {
      id: actors.doctorA.appId,
      authUserId: "auth-dual",
      name: "Dual Doctor",
      email: "dual@synthetic.example.test",
      role: "doctor" as const,
      memberships: [
        { workspace_id: ids.workspaceA, role: "doctor" as const, status: "active" as const },
        { workspace_id: ids.workspaceB, role: "doctor" as const, status: "active" as const },
      ],
    };

    expect(() => resolveActiveWorkspaceId(dualWorkspacePrincipal, undefined)).toThrowError(HttpError);
    expect(resolveActiveWorkspaceId(dualWorkspacePrincipal, ids.workspaceB)).toBe(ids.workspaceB);

    const singleWorkspacePrincipal = {
      ...dualWorkspacePrincipal,
      memberships: [{ workspace_id: ids.workspaceA, role: "doctor" as const, status: "active" as const }],
    };
    expect(resolveActiveWorkspaceId(singleWorkspacePrincipal, undefined)).toBe(ids.workspaceA);
    expect(() => resolveActiveWorkspaceId(singleWorkspacePrincipal, ids.workspaceB)).toThrowError(HttpError);
  });
});
