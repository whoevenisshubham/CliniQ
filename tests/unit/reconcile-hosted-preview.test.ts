import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  FORWARD_MIGRATION_PROBES,
  SEED_EXPECTED_IDENTIFIERS,
} from "../../scripts/migration-probes-manifest.mjs";
import {
  buildSanitizedReconciliationSummary,
  classifyForwardMigrations,
  classifySeedState,
  evaluateMigrationEvidence,
  normalizeIdentityArgTypes,
  probePreviewBuildHttp,
  queryObjectPresence,
  runReadOnlyPreviewReconciliation,
  signatureKey,
  TARGET_PREVIEW_REF,
  validatePreviewDatabaseUrl,
} from "../../scripts/reconcile-hosted-preview.mjs";

const rolloutPlan = JSON.parse(
  readFileSync(path.join(process.cwd(), "docs/rollout/generated-rollout-plan.json"), "utf8")
);

/**
 * Builds a complete, realistic catalog snapshot satisfying every schema & security invariant
 * across all 22 forward migrations (with configurable seed completeness).
 */
function buildRealisticDetectedCatalog({ seedMode = "complete" } = {}) {
  const tables: Array<{ schema: string; table: string; rlsEnabled: boolean; forceRls: boolean }> = [];
  const columns: Array<{ schema: string; table: string; column: string; dataType: string; isNullable: string }> = [];
  const constraints: Array<{ schema: string; table: string; name: string; contype: string; confdeltype: string; validated: boolean; definition: string }> = [];
  const indexes: Array<{ schema: string; table: string; name: string; isUnique: boolean; isValid: boolean; indexdef: string }> = [];
  const triggers: Array<{ schema: string; table: string; name: string; functionSchema: string; functionName: string; timing: string; events: string[] }> = [];
  const policies: Array<{ schema: string; table: string; name: string; permissive: string; cmd: string; roles: string[]; qual: string; withCheck: string | null }> = [];
  const functions: Array<{ schema: string; name: string; identityArgs: string; securityDefiner: boolean; proconfig: string[]; bodyMd5: string; executeRoles: string[]; semanticFlags: Record<string, boolean> }> = [];
  const tableGrants: Record<string, Record<string, string[]>> = {};
  const extensions: Array<{ name: string; version: string }> = [];

  for (const probe of FORWARD_MIGRATION_PROBES) {
    for (const ext of probe.extensions ?? []) {
      if (!extensions.some((e) => e.name === ext)) {
        extensions.push({ name: ext, version: ext === "vector" ? "0.8.0" : "1.6" });
      }
    }

    for (const tp of probe.tables ?? []) {
      const fq = `${tp.schema}.${tp.table}`.toLowerCase();
      if (!tables.some((t) => `${t.schema}.${t.table}`.toLowerCase() === fq)) {
        tables.push({
          schema: tp.schema,
          table: tp.table,
          rlsEnabled: tp.requireRls ?? true,
          forceRls: tp.requireForceRls ?? false,
        });
      }
      tableGrants[fq] ??= {};
      if (tp.exactPrivilegesByRole) {
        for (const [role, privs] of Object.entries(tp.exactPrivilegesByRole)) {
          tableGrants[fq][role] = [...privs];
        }
      }
    }

    for (const cp of probe.columns ?? []) {
      const fq = `${cp.schema}.${cp.table}.${cp.column}`.toLowerCase();
      if (!columns.some((c) => `${c.schema}.${c.table}.${c.column}`.toLowerCase() === fq)) {
        columns.push({
          schema: cp.schema,
          table: cp.table,
          column: cp.column,
          dataType: cp.dataType ?? "text",
          isNullable: cp.notNull ? "NO" : "YES",
        });
      }
    }

    for (const kp of probe.constraints ?? []) {
      const key = `${kp.schema}.${kp.table}:${kp.name}`.toLowerCase();
      const idx = constraints.findIndex((c) => `${c.schema}.${c.table}:${c.name}`.toLowerCase() === key);
      const entry = {
        schema: kp.schema,
        table: kp.table,
        name: kp.name,
        contype: kp.type ?? "c",
        confdeltype: kp.onDelete ?? "a",
        validated: true,
        definition: (kp.defIncludes ?? []).join(" ") || "CHECK (true)",
      };
      if (idx >= 0) constraints[idx] = entry;
      else constraints.push(entry);
    }

    for (const ip of probe.indexes ?? []) {
      if ("supersededByIndex" in ip && ip.supersededByIndex) continue;
      const key = `${ip.schema}.${ip.name}`.toLowerCase();
      indexes.push({
        schema: ip.schema,
        table: ip.table,
        name: ip.name,
        isUnique: Boolean(ip.unique),
        isValid: true,
        indexdef: `CREATE ${ip.unique ? "UNIQUE " : ""}INDEX ${ip.name} ON ${ip.schema}.${ip.table} (${(ip.defIncludes ?? ["id"]).join(", ")})`,
      });
    }

    for (const tr of probe.triggers ?? []) {
      triggers.push({
        schema: tr.schema,
        table: tr.table,
        name: tr.name,
        functionSchema: tr.functionSchema,
        functionName: tr.functionName,
        timing: tr.timing ?? "BEFORE",
        events: tr.events ?? ["INSERT"],
      });
    }

    for (const pol of probe.policies ?? []) {
      const key = `${pol.schema}.${pol.table}:${pol.name}`.toLowerCase();
      const idx = policies.findIndex((p) => `${p.schema}.${p.table}:${p.name}`.toLowerCase() === key);
      if (!tables.some((t) => `${t.schema}.${t.table}`.toLowerCase() === `${pol.schema}.${pol.table}`.toLowerCase())) {
        tables.push({ schema: pol.schema, table: pol.table, rlsEnabled: true, forceRls: false });
      }
      const entry = {
        schema: pol.schema,
        table: pol.table,
        name: pol.name,
        permissive: "PERMISSIVE",
        cmd: pol.cmd ?? "SELECT",
        roles: pol.roles ?? ["authenticated"],
        qual: (pol.qualIncludes ?? ["true"]).join(" AND "),
        withCheck: null,
      };
      if (idx >= 0) policies[idx] = entry;
      else policies.push(entry);
    }

    for (const fp of probe.functions ?? []) {
      const sig = signatureKey(fp.schema, fp.name, normalizeIdentityArgTypes(fp.identityArgs));
      const idx = functions.findIndex(
        (f) => signatureKey(f.schema, f.name, normalizeIdentityArgTypes(f.identityArgs)) === sig
      );
      const prevFlags = idx >= 0 ? functions[idx].semanticFlags ?? {} : {};
      const nextFlags = { ...prevFlags };
      for (const fl of fp.semanticFlags ?? []) nextFlags[fl] = true;
      const executeRoles =
        fp.allowedExecuteRoles ?? (idx >= 0 ? functions[idx].executeRoles : []);

      const entry = {
        schema: fp.schema,
        name: fp.name,
        identityArgs: fp.identityArgs,
        securityDefiner: fp.securityDefiner ?? true,
        proconfig: fp.requireSearchPath ? ["search_path=pg_catalog"] : [],
        bodyMd5: "0".repeat(32),
        executeRoles,
        semanticFlags: nextFlags,
      };
      if (idx >= 0) functions[idx] = entry;
      else functions.push(entry);
    }
  }

  // Ensure baseline workspace/users tables for seed checks exist in detected catalog
  for (const baseTbl of ["workspaces", "users", "patients", "consultations", "emr_versions", "prescriptions", "documents", "family_members", "illustrative_tariffs"]) {
    if (!tables.some((t) => t.schema === "public" && t.table === baseTbl)) {
      tables.push({ schema: "public", table: baseTbl, rlsEnabled: true, forceRls: false });
    }
  }

  let seedEvidence;
  if (seedMode === "complete") {
    seedEvidence = {
      status: "INSPECTED",
      workspaceExists: true,
      workspaceIsDemo: true,
      usersMatched: SEED_EXPECTED_IDENTIFIERS.userIds.length,
      patientsMatched: SEED_EXPECTED_IDENTIFIERS.patientIds.length,
      consultationsMatched: SEED_EXPECTED_IDENTIFIERS.consultationIds.length,
      emrVersionsMatched: SEED_EXPECTED_IDENTIFIERS.emrVersionIds.length,
      prescriptionsMatched: SEED_EXPECTED_IDENTIFIERS.prescriptionIds.length,
      documentsMatched: SEED_EXPECTED_IDENTIFIERS.documentIds.length,
      familyMembersMatched: SEED_EXPECTED_IDENTIFIERS.familyMemberIds.length,
      tariffPresent: true,
      nonDemoConflictCount: 0,
    };
  } else if (seedMode === "partial") {
    seedEvidence = {
      status: "INSPECTED",
      workspaceExists: true,
      workspaceIsDemo: true,
      usersMatched: 4,
      patientsMatched: 2,
      consultationsMatched: 0,
      emrVersionsMatched: 0,
      prescriptionsMatched: 0,
      documentsMatched: 0,
      familyMembersMatched: 0,
      tariffPresent: false,
      nonDemoConflictCount: 0,
    };
  } else if (seedMode === "unexpected") {
    seedEvidence = {
      status: "INSPECTED",
      workspaceExists: true,
      workspaceIsDemo: false,
      usersMatched: SEED_EXPECTED_IDENTIFIERS.userIds.length,
      patientsMatched: SEED_EXPECTED_IDENTIFIERS.patientIds.length,
      consultationsMatched: SEED_EXPECTED_IDENTIFIERS.consultationIds.length,
      emrVersionsMatched: SEED_EXPECTED_IDENTIFIERS.emrVersionIds.length,
      prescriptionsMatched: SEED_EXPECTED_IDENTIFIERS.prescriptionIds.length,
      documentsMatched: SEED_EXPECTED_IDENTIFIERS.documentIds.length,
      familyMembersMatched: SEED_EXPECTED_IDENTIFIERS.familyMemberIds.length,
      tariffPresent: true,
      nonDemoConflictCount: 2,
    };
  } else if (seedMode === "insufficient") {
    seedEvidence = { status: "UNAVAILABLE", permissionDenied: true };
  } else {
    seedEvidence = {
      status: "INSPECTED",
      workspaceExists: false,
      workspaceIsDemo: null,
      usersMatched: 0,
      patientsMatched: 0,
      consultationsMatched: 0,
      emrVersionsMatched: 0,
      prescriptionsMatched: 0,
      documentsMatched: 0,
      familyMembersMatched: 0,
      tariffPresent: false,
      nonDemoConflictCount: 0,
    };
  }

  return {
    tables,
    columns,
    constraints,
    indexes,
    triggers,
    policies,
    functions,
    tableGrants,
    extensions,
    seedEvidence,
    permissionErrors: [] as string[],
  };
}

describe("M8.4.1 complete hosted reconciliation manifest, classifier & connection guards", () => {
  it("defines exact probe definitions for all 23 forward migrations matching generated-rollout-plan.json", () => {
    expect(FORWARD_MIGRATION_PROBES).toHaveLength(23);
    expect(FORWARD_MIGRATION_PROBES.map((p) => ({ order: p.order, file: p.file }))).toEqual(
      rolloutPlan.executionOrder.map((m: { order: number; file: string }) => ({
        order: m.order,
        file: m.file,
      }))
    );

    for (const probe of FORWARD_MIGRATION_PROBES) {
      const checkCount =
        (probe.tables?.length ?? 0) +
        (probe.columns?.length ?? 0) +
        (probe.constraints?.length ?? 0) +
        (probe.indexes?.length ?? 0) +
        (probe.triggers?.length ?? 0) +
        (probe.policies?.length ?? 0) +
        (probe.functions?.length ?? 0) +
        (probe.extensions?.length ?? 0) +
        (probe.seedCheck ? 1 : 0);
      expect(checkCount).toBeGreaterThanOrEqual(1);
    }
  });

  it("enforces session-mode TLS port 5432, rejects transaction pooler port 6543 and insecure sslmode", () => {
    expect(validatePreviewDatabaseUrl("")).toMatchObject({ ok: false, code: "BLOCKED_CREDENTIALS" });
    expect(validatePreviewDatabaseUrl("postgresql://postgres:pw@127.0.0.1:54322/postgres")).toMatchObject({
      ok: false,
      code: "TARGET_PROJECT_MISMATCH",
    });
    expect(
      validatePreviewDatabaseUrl(
        `postgresql://postgres.${TARGET_PREVIEW_REF}:secret@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?sslmode=require`
      )
    ).toMatchObject({ ok: false, code: "INVALID_CONNECTION_MODE" });
    expect(
      validatePreviewDatabaseUrl(
        `postgresql://postgres:secret@db.${TARGET_PREVIEW_REF}.supabase.co:5432/postgres?sslmode=no-verify`
      )
    ).toMatchObject({ ok: false, code: "INSECURE_SSL_MODE" });

    const pooler5432 = validatePreviewDatabaseUrl(
      `postgresql://postgres.${TARGET_PREVIEW_REF}:secret@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require`
    );
    expect(pooler5432.ok).toBe(true);
    expect(pooler5432.connectionMode).toBe("supabase-session-pooler");
    expect(pooler5432.pgConfig?.ssl).toMatchObject({ rejectUnauthorized: true });

    const direct5432 = validatePreviewDatabaseUrl(
      `postgresql://postgres:secret@db.${TARGET_PREVIEW_REF}.supabase.co:5432/postgres?sslmode=require`
    );
    expect(direct5432.ok).toBe(true);
    expect(direct5432.connectionMode).toBe("supabase-direct-session");
  });

  it("classifies all 23 migrations APPLIED_MATCH only when full ledger + complete catalog + seed match", () => {
    const catalog = buildRealisticDetectedCatalog({ seedMode: "complete" });
    const allVersions = new Set(FORWARD_MIGRATION_PROBES.map((p) => p.version));
    const results = classifyForwardMigrations(rolloutPlan, allVersions, catalog, "PRESENT");
    expect(results).toHaveLength(23);
    expect(results.every((r) => r.classification === "APPLIED_MATCH")).toBe(true);

    // Full signatures WITHOUT ledger => APPLIED_UNTRACKED (never APPLIED_MATCH!)
    const untracked = classifyForwardMigrations(rolloutPlan, new Set(), catalog, "PRESENT");
    expect(untracked.every((r) => r.classification === "APPLIED_UNTRACKED")).toBe(true);

    const noLedger = classifyForwardMigrations(rolloutPlan, null, catalog, "ABSENT");
    expect(noLedger.every((r) => r.classification === "APPLIED_UNTRACKED")).toBe(true);
  });

  it("detects overload mismatch, definition drift, wrong-table trigger, policy role/expr drift, RLS/FORCE RLS, grants, invalid index, unvalidated constraint, and overlapping 202610290005", () => {
    const allVersions = new Set(FORWARD_MIGRATION_PROBES.map((p) => p.version));

    // 1. Old 4-arg speech_reserve overload present -> M2 drifts
    const cOverload = buildRealisticDetectedCatalog();
    cOverload.functions.push({
      schema: "public",
      name: "speech_reserve",
      identityArgs: "uuid, text, text, integer",
      securityDefiner: true,
      proconfig: ["search_path=pg_catalog"],
      bodyMd5: "1".repeat(32),
      executeRoles: ["service_role"],
      semanticFlags: {},
    });
    const m2Overload = classifyForwardMigrations(rolloutPlan, allVersions, cOverload, "PRESENT").find(
      (r) => r.order === 2
    );
    expect(m2Overload?.classification).toBe("APPLIED_DRIFT");
    expect(m2Overload?.failedChecks.some((c: string) => c.includes("absent_fn:public.speech_reserve"))).toBe(true);

    // 2. Function definition drift (missing search_path & prosecdef false on create_consultation_atomic)
    const cFnDrift = buildRealisticDetectedCatalog();
    const atomicFn = cFnDrift.functions.find((f) => f.name === "create_consultation_atomic")!;
    atomicFn.proconfig = [];
    atomicFn.securityDefiner = false;
    const m16Drift = classifyForwardMigrations(rolloutPlan, allVersions, cFnDrift, "PRESENT").find(
      (r) => r.order === 16
    );
    expect(m16Drift?.classification).toBe("APPLIED_DRIFT");
    expect(m16Drift?.failedChecks).toEqual(
      expect.arrayContaining([
        expect.stringContaining("prosecdef"),
        expect.stringContaining("missing_search_path"),
      ])
    );

    // 3. Trigger attached to wrong table
    const cWrongTrig = buildRealisticDetectedCatalog();
    const sealTrig = cWrongTrig.triggers.find((t) => t.name === "trg_emr_version_prepare_seal")!;
    sealTrig.table = "clinical_drafts";
    const m14TrigDrift = classifyForwardMigrations(rolloutPlan, allVersions, cWrongTrig, "PRESENT").find(
      (r) => r.order === 14
    );
    expect(m14TrigDrift?.classification).toBe("APPLIED_DRIFT");
    expect(m14TrigDrift?.failedChecks).toContain("trigger:public.emr_versions:trg_emr_version_prepare_seal:missing");

    // 4. Policy role mismatch + expression drift (presence present) on realtime.messages
    const cPolDrift = buildRealisticDetectedCatalog();
    const rtPol = cPolDrift.policies.find((p) => p.name === "clinic_queue_private_read")!;
    rtPol.roles = ["anon", "authenticated"];
    rtPol.qual = "(extension = ANY (ARRAY['broadcast', 'presence'])) AND can_subscribe_clinic_queue(topic)";
    const m21PolDrift = classifyForwardMigrations(rolloutPlan, allVersions, cPolDrift, "PRESENT").find(
      (r) => r.order === 21
    );
    expect(m21PolDrift?.classification).toBe("APPLIED_DRIFT");
    expect(m21PolDrift?.failedChecks.some((c: string) => c.includes("roles("))).toBe(true);
    expect(m21PolDrift?.failedChecks.some((c: string) => c.includes("qual_forbidden(presence)"))).toBe(true);

    // 5. RLS disabled & FORCE RLS drift
    const cRlsDisabled = buildRealisticDetectedCatalog();
    cRlsDisabled.tables.find((t) => t.table === "demo_sessions")!.rlsEnabled = false;
    const m17RlsDrift = classifyForwardMigrations(rolloutPlan, allVersions, cRlsDisabled, "PRESENT").find(
      (r) => r.order === 17
    );
    expect(m17RlsDrift?.classification).toBe("APPLIED_DRIFT");
    expect(m17RlsDrift?.failedChecks).toContain("table:public.demo_sessions:rls_disabled");

    const forceDriftRes = evaluateMigrationEvidence(
      {
        order: 99,
        file: "synthetic_force_rls.sql",
        version: "202699990001",
        summary: "force rls test",
        tables: [{ schema: "public", table: "demo_sessions", requireRls: true, requireForceRls: true }],
      },
      "PRESENT",
      new Set(["202699990001"]),
      buildRealisticDetectedCatalog()
    );
    expect(forceDriftRes.classification).toBe("APPLIED_DRIFT");
    expect(forceDriftRes.failedChecks).toContain("table:public.demo_sessions:force_rls_disabled");

    // 6. Missing function grant + excessive table DELETE grant on operator audit
    const cGrantDrift = buildRealisticDetectedCatalog();
    cGrantDrift.functions.find((f) => f.name === "provision_demo_session")!.executeRoles = [];
    cGrantDrift.tableGrants["public.demo_cleanup_operator_audit"]["service_role"].push("DELETE");
    const grantRes = classifyForwardMigrations(rolloutPlan, allVersions, cGrantDrift, "PRESENT");
    expect(grantRes.find((r) => r.order === 19)?.failedChecks).toContain(
      "fn:public.provision_demo_session(uuid,uuid,text,text,int4,int4,text):missing_grant(service_role)"
    );
    expect(grantRes.find((r) => r.order === 22)?.failedChecks.some((c: string) => c.includes("grant_drift"))).toBe(true);

    // 7. Invalid index & unvalidated constraint + CASCADE FK drift
    const cIdxConDrift = buildRealisticDetectedCatalog();
    cIdxConDrift.indexes.find((i) => i.name === "consultations_workspace_idempotency_uq")!.isValid = false;
    cIdxConDrift.constraints.find((c) => c.name === "demo_cleanup_operator_audit_item_id_fkey")!.confdeltype = "c";
    cIdxConDrift.constraints.find((c) => c.name === "billing_drafts_payment_status_check")!.validated = false;
    const idxConRes = classifyForwardMigrations(rolloutPlan, allVersions, cIdxConDrift, "PRESENT");
    expect(idxConRes.find((r) => r.order === 16)?.failedChecks).toContain(
      "index:public.consultations_workspace_idempotency_uq:invalid"
    );
    expect(idxConRes.find((r) => r.order === 22)?.failedChecks).toContain(
      "constraint:public.demo_cleanup_operator_audit:demo_cleanup_operator_audit_item_id_fkey:on_delete(c!=r)"
    );
    expect(idxConRes.find((r) => r.order === 14)?.failedChecks).toContain(
      "constraint:public.billing_drafts:billing_drafts_payment_status_check:unvalidated"
    );

    // 8. Overlapping 202610290005_extended_streaming MUST NEVER pass when function signatures exist without 180s semantic invariants
    const cOverlapDrift = buildRealisticDetectedCatalog();
    const markFn = cOverlapDrift.functions.find((f) => f.name === "speech_stream_mark")!;
    markFn.semanticFlags = { hasExtended180sMark: false, hasMsLeaseInterval: false };
    const m13Drift = classifyForwardMigrations(rolloutPlan, allVersions, cOverlapDrift, "PRESENT").find(
      (r) => r.order === 13
    );
    expect(m13Drift?.classification).toBe("APPLIED_DRIFT");
    expect(m13Drift?.failedChecks).toContain("fn:public.speech_stream_mark(uuid):semantic_drift(hasExtended180sMark)");

    // 9. match_patient_knowledge works with either `vector` or `extensions.vector`
    const cExtVec = buildRealisticDetectedCatalog();
    cExtVec.functions.find((f) => f.name === "match_patient_knowledge")!.identityArgs =
      "p_patient_id uuid, p_query text, p_embedding extensions.vector, p_limit integer";
    expect(
      classifyForwardMigrations(rolloutPlan, allVersions, cExtVec, "PRESENT").find((r) => r.order === 14)
        ?.classification
    ).toBe("APPLIED_MATCH");
  });

  it("distinguishes all 5 seed states, LEDGER_ONLY, PARTIAL_UNTRACKED, absent optional extensions, and insufficient permissions", () => {
    expect(classifySeedState(buildRealisticDetectedCatalog({ seedMode: "absent" }).seedEvidence).state).toBe("SEED_ABSENT");
    expect(classifySeedState(buildRealisticDetectedCatalog({ seedMode: "partial" }).seedEvidence).state).toBe("SEED_PARTIAL");
    expect(classifySeedState(buildRealisticDetectedCatalog({ seedMode: "complete" }).seedEvidence).state).toBe("SEED_COMPLETE");
    expect(classifySeedState(buildRealisticDetectedCatalog({ seedMode: "unexpected" }).seedEvidence).state).toBe("SEED_UNEXPECTED");
    expect(classifySeedState(buildRealisticDetectedCatalog({ seedMode: "insufficient" }).seedEvidence).state).toBe(
      "INSUFFICIENT_EVIDENCE"
    );

    // Seed absent + ledger entry => LEDGER_ONLY
    const absentSeedCat = buildRealisticDetectedCatalog({ seedMode: "absent" });
    const seedLedgerOnly = classifyForwardMigrations(rolloutPlan, new Set(["202612140002"]), absentSeedCat, "PRESENT").find(
      (r) => r.order === 15
    );
    expect(seedLedgerOnly?.classification).toBe("LEDGER_ONLY");

    // Empty catalog + ledger entry on schema migration => LEDGER_ONLY
    const emptyCat = {
      tables: [],
      columns: [],
      constraints: [],
      indexes: [],
      triggers: [],
      policies: [],
      functions: [],
      tableGrants: {},
      extensions: [] as Array<{ name: string; version: string }>,
      seedEvidence: { status: "UNAVAILABLE" },
      permissionErrors: [] as string[],
    };
    expect(
      classifyForwardMigrations(rolloutPlan, new Set(["202612150001"]), emptyCat, "PRESENT").find(
        (r) => r.order === 16
      )?.classification
    ).toBe("LEDGER_ONLY");
    expect(
      classifyForwardMigrations(rolloutPlan, new Set(), emptyCat, "PRESENT").find((r) => r.order === 16)
        ?.classification
    ).toBe("NOT_APPLIED");

    // Absent optional extension => PARTIAL_UNTRACKED (if not in ledger)
    const missingExtCat = buildRealisticDetectedCatalog();
    missingExtCat.extensions = [];
    expect(
      classifyForwardMigrations(rolloutPlan, new Set(), missingExtCat, "PRESENT").find((r) => r.order === 14)
        ?.classification
    ).toBe("PARTIAL_UNTRACKED");

    // Permission error -> UNKNOWN (never NOT_APPLIED!)
    const permErrCat = buildRealisticDetectedCatalog();
    permErrCat.permissionErrors = ["INSUFFICIENT_PERMISSION(pg_proc)"];
    const permOut = classifyForwardMigrations(rolloutPlan, new Set(), permErrCat, "PRESENT");
    expect(permOut.every((m) => m.classification === "UNKNOWN")).toBe(true);
  });

  it("enforces read-only transaction rollback, client closure on errors, and zero credential/PHI/body leakage in reports", async () => {
    const events: string[] = [];
    class FailingReadOnlyClient {
      async connect() {
        events.push("connect");
      }
      async query(sqlText: string) {
        events.push(sqlText.trim().split("\n")[0]);
        if (sqlText.includes("pg_class")) {
          throw new Error("Simulated mid-inspection catalog failure postgresql://user:topsecretpw@db.example/postgres");
        }
        return { rows: [] };
      }
      async end() {
        events.push("end");
      }
    }

    const secretPw = "ultra_secret_password_999";
    const errOut = await runReadOnlyPreviewReconciliation(
      {
        CLINIQ_PREVIEW_DATABASE_URL: `postgresql://postgres:${secretPw}@db.${TARGET_PREVIEW_REF}.supabase.co:5432/postgres?sslmode=require`,
      },
      { skipHttp: true, ClientCtor: FailingReadOnlyClient }
    );

    expect(errOut.status).toBe("DB_INSPECTION_ERROR");
    expect(events[0]).toBe("connect");
    expect(events[1]).toBe("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    expect(events).toContain("ROLLBACK");
    expect(events[events.length - 1]).toBe("end");

    const serialized = JSON.stringify(errOut);
    expect(serialized).not.toContain(secretPw);
    expect(serialized).not.toContain("topsecretpw");
    expect(serialized).not.toContain(`db.${TARGET_PREVIEW_REF}.supabase.co`);
    expect(errOut.sanitizedSummary?.goNoGoStatus).toBe("NO_GO");

    // Permission denied inside queryObjectPresence classifies cleanly as permissionErrors rather than missing objects
    const permClient = {
      async query(sqlText: string) {
        if (sqlText.includes("has_migration_ledger")) {
          return { rows: [{ database_name: "postgres", server_version: "17.0", has_migration_ledger: true, has_preview_provisioning: false }] };
        }
        const permErr = Object.assign(new Error("permission denied for relation pg_proc"), { code: "42501" });
        if (sqlText.includes("pg_proc")) throw permErr;
        return { rows: [] };
      },
    };
    const permInspect = await queryObjectPresence(permClient);
    expect(permInspect.detected.permissionErrors).toContain("INSUFFICIENT_PERMISSION(pg_proc)");

    // Build check handles Vercel SSO
    const ssoRes = await probePreviewBuildHttp("https://cliniqplus.vercel.app", {
      fetcher: vi.fn(async () =>
        new Response("", { status: 302, headers: { location: "https://vercel.com/sso-api?url=..." } })
      ),
    });
    expect(ssoRes.status).toBe("BLOCKED_VERCEL_SSO");
    const summary = buildSanitizedReconciliationSummary(errOut);
    expect(summary.connectionMode).toBe("supabase-session-pooler".includes("missing") ? "x" : "supabase-direct-session");
  });

  it("verifies read-only SQL Editor scripts enforce REPEATABLE READ READ ONLY, ROLLBACK, and contain zero DML/DDL", () => {
    for (const relPath of [
      "scripts/hosted-reconciliation-readonly.sql",
      "scripts/optional-preservation-snapshot.sql",
    ]) {
      const sql = readFileSync(path.join(process.cwd(), relPath), "utf8");
      expect(sql).toMatch(/BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;/);
      expect(sql).toMatch(/SET LOCAL statement_timeout/);
      expect(sql).toMatch(/ROLLBACK;\s*$/);
      expect(sql).not.toMatch(/\b(CREATE TABLE|CREATE FUNCTION|ALTER TABLE|DROP TABLE|TRUNCATE\s+(?:TABLE|public\.|private\.)|INSERT INTO|UPDATE public\.|DELETE FROM|provision_demo_session|cleanup_demo_session)\b/i);
      expect(sql).not.toContain("pg_get_functiondef(");
    }

    const reconSql = readFileSync(path.join(process.cwd(), "scripts/hosted-reconciliation-readonly.sql"), "utf8");
    for (let i = 1; i <= 15; i += 1) {
      expect(reconSql).toContain(`-- [${i}]`);
    }
  });

  it("enforces M8.4.2 migration-source invariants and evaluator privilege-matrix classifications for order 16 & 23", () => {
    expect(FORWARD_MIGRATION_PROBES).toHaveLength(23);
    const probe16 = FORWARD_MIGRATION_PROBES.find((p) => p.order === 16)!;
    const probe23 = FORWARD_MIGRATION_PROBES.find((p) => p.order === 23)!;
    expect(probe23.file).toBe("supabase/migrations/202612180001_revoke_public_consultation_rpc_execute.sql");

    // Migration 16 updated in M8.6 to close PUBLIC, anon, authenticated EXECUTE before order 23
    const m16Order = rolloutPlan.executionOrder.find((e: { order: number }) => e.order === 16);
    expect(m16Order?.matchesCommitted).toBe(true);
    const m16Sql = readFileSync(path.join(process.cwd(), probe16.file), "utf8");
    expect(m16Sql).toMatch(/FROM PUBLIC,\s*anon,\s*authenticated;/);

    // Migration 23 source invariants
    const m23Sql = readFileSync(path.join(process.cwd(), probe23.file), "utf8");
    expect(m23Sql).toMatch(/^\s*(?:--[^\n]*\r?\n\s*)*BEGIN;/);
    expect(m23Sql).toMatch(/COMMIT;\s*$/);
    expect(m23Sql).toMatch(/REVOKE ALL ON FUNCTION public\.create_consultation_atomic\(/);
    expect(m23Sql).toMatch(/uuid,\s*uuid,\s*uuid,\s*text,\s*text,\s*text,\s*uuid,\s*text,\s*jsonb,\s*uuid,\s*text,\s*text,\s*timestamptz,\s*text/);
    expect(m23Sql).toMatch(/FROM PUBLIC,\s*anon,\s*authenticated;/);
    expect(m23Sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.create_consultation_atomic\(/);
    expect(m23Sql).toMatch(/TO service_role;/);
    expect(m23Sql).toContain("NOTIFY pgrst, 'reload schema';");
    expect(m23Sql).not.toMatch(/\b(CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION|CREATE\s+TABLE|ALTER\s+TABLE|SECURITY\s+INVOKER)\b/i);

    // Evaluator: ledger present + forbidden anon/authenticated grants => APPLIED_DRIFT
    const driftedCatalog = buildRealisticDetectedCatalog();
    const driftedFn = driftedCatalog.functions.find((f) => f.name === "create_consultation_atomic")!;
    driftedFn.executeRoles = ["anon", "authenticated", "service_role"];
    const ledgerWithAll = new Set(FORWARD_MIGRATION_PROBES.map((p) => p.version));
    expect(evaluateMigrationEvidence(probe16, "PRESENT", ledgerWithAll, driftedCatalog).classification).toBe("APPLIED_DRIFT");
    expect(evaluateMigrationEvidence(probe23, "PRESENT", ledgerWithAll, driftedCatalog).classification).toBe("APPLIED_DRIFT");

    // Evaluator: ledger absent + forbidden grants => PARTIAL_UNTRACKED
    expect(evaluateMigrationEvidence(probe16, "ABSENT", new Set(), driftedCatalog).classification).toBe("PARTIAL_UNTRACKED");
    expect(evaluateMigrationEvidence(probe23, "ABSENT", new Set(), driftedCatalog).classification).toBe("PARTIAL_UNTRACKED");

    // Evaluator: ledger absent + function missing => NOT_APPLIED (never APPLIED_MATCH)
    const emptyCatalog = buildRealisticDetectedCatalog();
    emptyCatalog.functions = emptyCatalog.functions.filter((f) => f.name !== "create_consultation_atomic");
    expect(evaluateMigrationEvidence(probe23, "ABSENT", new Set(), emptyCatalog).classification).toBe("NOT_APPLIED");

    // Evaluator: ledger absent + corrected privileges => APPLIED_UNTRACKED (never APPLIED_MATCH)
    const fixedCatalog = buildRealisticDetectedCatalog();
    expect(evaluateMigrationEvidence(probe23, "ABSENT", new Set(), fixedCatalog).classification).toBe("APPLIED_UNTRACKED");
    expect(evaluateMigrationEvidence(probe23, "PRESENT", new Set(["202612150001"]), fixedCatalog).classification).toBe("APPLIED_UNTRACKED");

    // Evaluator: ledger unreadable + corrected privileges => UNKNOWN
    expect(evaluateMigrationEvidence(probe23, "UNREADABLE", new Set(), fixedCatalog).classification).toBe("UNKNOWN");

    // Evaluator: missing executeRoles evidence must never silently pass
    const missingPrivCatalog = buildRealisticDetectedCatalog();
    const noPrivFn = missingPrivCatalog.functions.find((f) => f.name === "create_consultation_atomic")!;
    delete (noPrivFn as { executeRoles?: string[] }).executeRoles;
    const noPrivEval = evaluateMigrationEvidence(probe23, "PRESENT", ledgerWithAll, missingPrivCatalog);
    expect(noPrivEval.classification).toBe("UNKNOWN");
    expect(noPrivEval.unknownChecks.some((u: string) => u.includes("privilege_evidence_missing"))).toBe(true);
  });

  it("distinguishes exact predecessor state (NOT_APPLIED) from true PARTIAL_UNTRACKED on orders 13, 18, and 19 and validates /api/build shape", async () => {
    const base = buildRealisticDetectedCatalog();

    // Order 13 with exact predecessor 202610260002 limits/bodies => NOT_APPLIED
    const pred13Catalog = structuredClone(base);
    for (const c of pred13Catalog.constraints) {
      if (c.name === "speech_operations_duration_ms_check") c.definition = "CHECK (duration_ms <= 60000)";
      if (c.name === "speech_operations_byte_count_check") c.definition = "CHECK (byte_count <= 1920044)";
    }
    for (const f of pred13Catalog.functions) {
      if (f.name === "speech_stream_mark") {
        f.semanticFlags = { ...f.semanticFlags, hasPredecessor60sMark: true, hasExtended180sMark: false, hasMsLeaseInterval: false };
      }
      if (f.name === "speech_stream_receipt") {
        f.semanticFlags = { ...f.semanticFlags, hasPredecessor1920kReceipt: true, hasExtended5760kReceipt: false };
      }
    }
    const probe13 = FORWARD_MIGRATION_PROBES.find((p) => p.order === 13)!;
    expect(evaluateMigrationEvidence(probe13, "ABSENT", null, pred13Catalog).classification).toBe("NOT_APPLIED");

    // If order 13 has mixed state (60s mark but missing predecessor constraint), retain PARTIAL_UNTRACKED
    const mixed13 = structuredClone(pred13Catalog);
    mixed13.constraints = mixed13.constraints.filter((c) => c.name !== "speech_operations_duration_ms_check");
    expect(evaluateMigrationEvidence(probe13, "ABSENT", null, mixed13).classification).toBe("PARTIAL_UNTRACKED");

    // Orders 18 & 19 with only 202610230001 baseline helpers and zero M7.1/M7.2 target objects => NOT_APPLIED
    const pred18Catalog = structuredClone(base);
    pred18Catalog.tables = pred18Catalog.tables.filter((t) => t.table !== "demo_storage_cleanup_queue");
    pred18Catalog.columns = pred18Catalog.columns.filter(
      (c) => !["auth_session_id", "retired_at", "patient_id", "demo_workspace_id", "claim_token", "claimed_by", "lease_until", "next_retry_at"].includes(c.column)
    );
    pred18Catalog.triggers = pred18Catalog.triggers.filter(
      (t) => !["trg_protect_baseline_patients", "trg_protect_baseline_workspace"].includes(t.name)
    );
    pred18Catalog.constraints = pred18Catalog.constraints.filter(
      (c) => !["demo_sessions_status_check", "demo_sessions_active_auth_session_chk"].includes(c.name)
    );
    pred18Catalog.indexes = pred18Catalog.indexes.filter(
      (i) => !["idx_patients_demo_workspace", "idx_demo_sessions_auth_session", "idx_demo_sessions_active_owner_auth_uniq", "idx_demo_storage_cleanup_claim"].includes(i.name)
    );
    pred18Catalog.policies = pred18Catalog.policies.map((p) =>
      p.name === "memberships_self" ? { ...p, qual: "(user_id = private.current_app_user_id())" } : p
    );
    const m7FnNames = new Set([
      "protect_baseline_demo_records",
      "is_demo_user",
      "current_demo_session_workspace",
      "_create_demo_sandbox",
      "provision_demo_session",
      "touch_demo_session",
      "rotate_demo_session",
      "retire_demo_session",
      "cleanup_demo_session",
      "complete_demo_storage_cleanup",
    ]);
    pred18Catalog.functions = pred18Catalog.functions
      .filter((f) => !m7FnNames.has(f.name))
      .map((f) =>
        ["current_app_user_id", "has_workspace_role", "owns_patient"].includes(f.name)
          ? { ...f, semanticFlags: { ...f.semanticFlags, hasDemoWorkspaceScope: false } }
          : f
      );

    const probe18 = FORWARD_MIGRATION_PROBES.find((p) => p.order === 18)!;
    const probe19 = FORWARD_MIGRATION_PROBES.find((p) => p.order === 19)!;
    expect(evaluateMigrationEvidence(probe18, "ABSENT", null, pred18Catalog).classification).toBe("NOT_APPLIED");
    expect(evaluateMigrationEvidence(probe19, "ABSENT", null, pred18Catalog).classification).toBe("NOT_APPLIED");

    // Mixed target/predecessor index (idx_demo_sessions_auth_session present while idx_patients_demo_workspace missing) => PARTIAL_UNTRACKED
    const mixedIdx18 = structuredClone(pred18Catalog);
    mixedIdx18.indexes.push({ schema: "public", table: "demo_sessions", name: "idx_demo_sessions_auth_session", isUnique: false, isValid: true, indexdef: "CREATE INDEX idx_demo_sessions_auth_session ON public.demo_sessions (auth_session_id)" });
    expect(evaluateMigrationEvidence(probe18, "ABSENT", null, mixedIdx18).classification).toBe("PARTIAL_UNTRACKED");

    // Target index present while required M7.2 columns absent => PARTIAL_UNTRACKED on order 19
    const mixedIdx19 = structuredClone(pred18Catalog);
    mixedIdx19.indexes.push({ schema: "public", table: "demo_storage_cleanup_queue", name: "idx_demo_storage_cleanup_claim", isUnique: false, isValid: true, indexdef: "CREATE INDEX idx_demo_storage_cleanup_claim ON public.demo_storage_cleanup_queue (status)" });
    expect(evaluateMigrationEvidence(probe19, "ABSENT", null, mixedIdx19).classification).toBe("PARTIAL_UNTRACKED");

    // /api/build validates actual sourceSha (40-hex) + parserSha256 (64-hex)
    const validBuild = await probePreviewBuildHttp("https://cliniqplus.vercel.app", {
      fetcher: vi.fn(async () =>
        new Response(JSON.stringify({ sourceSha: "a".repeat(40), parserSha256: "b".repeat(64) }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      ),
    });
    expect(validBuild.status).toBe("VERIFIED");
    expect(validBuild.buildIdentity).toEqual({ sourceSha: "a".repeat(40), parserSha256: "b".repeat(64) });

    const invalidBuild = await probePreviewBuildHttp("https://cliniqplus.vercel.app", {
      fetcher: vi.fn(async () =>
        new Response(JSON.stringify({ sourceSha: "bad", parserSha256: "short" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      ),
    });
    expect(invalidBuild.status).toBe("UNVERIFIED");
  });
});
