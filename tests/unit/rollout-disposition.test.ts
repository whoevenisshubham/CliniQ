import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  createDefaultManualDashboardEvidence,
  evaluateRolloutDisposition,
  EXPECTED_ORDER_16_PRIVILEGE_DRIFT,
  TARGET_PREVIEW_REF,
  validateEvidenceBundle,
} from "../../scripts/rollout-disposition.mjs";
import {
  buildSanitizedReconciliationSummary,
  classifyForwardMigrations,
} from "../../scripts/reconcile-hosted-preview.mjs";
import { FORWARD_MIGRATION_PROBES } from "../../scripts/migration-probes-manifest.mjs";
import {
  parsePlannerCliArgs,
  resolveSafeRepoPath,
  verifyRolloutProvenance,
} from "../../scripts/plan-preview-rollout.mjs";

function syncTotals(summary: ReturnType<typeof makeValidSummary>) {
  const totals = {
    APPLIED_MATCH: 0,
    NOT_APPLIED: 0,
    APPLIED_DRIFT: 0,
    PARTIAL_UNTRACKED: 0,
    APPLIED_UNTRACKED: 0,
    LEDGER_ONLY: 0,
    UNKNOWN: 0,
  };
  for (const m of summary.migrations) {
    totals[m.classification as keyof typeof totals] += 1;
  }
  summary.classificationTotals = totals;
  return summary;
}

const rolloutPlan = JSON.parse(
  readFileSync(path.join(process.cwd(), "docs/rollout/generated-rollout-plan.json"), "utf8")
);
const EXPECTED_SHA = "314ff69fa8e5d951eb3535db39586822ffe41a50";
const NOW_ISO = "2026-12-18T12:00:00.000Z";

function makeValidManualEvidence(overrides: Record<string, unknown> = {}) {
  const base = createDefaultManualDashboardEvidence(TARGET_PREVIEW_REF);
  for (const key of Object.keys(base.checks)) {
    (base.checks as Record<string, Record<string, unknown>>)[key] = {
      status: "VERIFIED",
      verifiedAt: "2026-12-18T11:30:00.000Z",
      ...(key === "deployedPreviewCommitIdentityVerified" ? { observedSha: EXPECTED_SHA } : {}),
    };
  }
  return { ...base, ...overrides };
}

function makeValidSummary(overrides: Record<string, unknown> = {}) {
  const migrations = rolloutPlan.executionOrder.map((m: { order: number; file: string }) => {
    const version = m.file.split("/").pop()!.split("_")[0];
    return {
      order: m.order,
      version,
      file: m.file,
      classification: "APPLIED_MATCH",
      inLedger: true,
      checksPassed: 3,
      checksFailed: 0,
      checksUnknown: 0,
      failedChecks: [],
      unknownChecks: [],
    };
  });

  return {
    schemaVersion: "2",
    sourceSha: EXPECTED_SHA,
    targetProjectRef: TARGET_PREVIEW_REF,
    connectionMode: "supabase-session-pooler",
    ledgerStatus: "PRESENT",
    remoteSchemaState: "INSPECTED",
    inspectedAt: "2026-12-18T11:00:00.000Z",
    classificationTotals: {
      APPLIED_MATCH: 23,
      NOT_APPLIED: 0,
      APPLIED_DRIFT: 0,
      PARTIAL_UNTRACKED: 0,
      APPLIED_UNTRACKED: 0,
      LEDGER_ONLY: 0,
      UNKNOWN: 0,
    },
    migrations,
    securitySummary: {
      tablesMissingRlsCount: 0,
      realtimeMessagesRls: true,
      realtimePolicyCount: 1,
      securityDefinerMissingSearchPathCount: 0,
      permissivePoliciesCount: 0,
    },
    storageMetadata: [],
    seedStatus: "SEED_COMPLETE",
    httpBuildCheck: {
      status: "VERIFIED",
      httpStatus: 200,
      redirectedToSso: false,
      buildIdentity: { sourceSha: EXPECTED_SHA, parserSha256: "b".repeat(64) },
    },
    unresolvedChecks: [],
    goNoGoStatus: "READY_FOR_OWNER_REVIEW",
    ...overrides,
  };
}

describe("M8.5A deterministic rollout planner & evidence gate", () => {
  it("validates evidence contract and rejects invalid, stale, future, mismatched, SSO-blocked, or secret/PHI-bearing inputs", () => {
    const validManual = makeValidManualEvidence();

    // Wrong project ref
    expect(
      evaluateRolloutDisposition({
        summary: makeValidSummary({ targetProjectRef: "wrongref" }),
        manualEvidence: validManual,
        rolloutPlan,
        expectedSourceSha: EXPECTED_SHA,
        nowIso: NOW_ISO,
      }).sanitizedSummary
    ).toMatchObject({ overallStatus: "NO_GO", hostedExecutionAuthorized: false });

    // Malformed & wrong source SHA
    expect(
      validateEvidenceBundle({
        summary: makeValidSummary({ sourceSha: "deadbeef" }),
        manualEvidence: validManual,
        rolloutPlan,
        expectedSourceSha: EXPECTED_SHA,
        nowIso: NOW_ISO,
      }).errors
    ).toContain("INVALID_SOURCE_SHA(deadbeef)");
    const otherSha = "a".repeat(40);
    expect(
      validateEvidenceBundle({
        summary: makeValidSummary({ sourceSha: otherSha }),
        manualEvidence: validManual,
        rolloutPlan,
        expectedSourceSha: EXPECTED_SHA,
        nowIso: NOW_ISO,
      }).errors
    ).toContain(`SOURCE_SHA_MISMATCH(${otherSha}!=${EXPECTED_SHA})`);

    // Stale > 24h & future timestamp
    expect(
      validateEvidenceBundle({
        summary: makeValidSummary({ inspectedAt: "2026-12-17T10:00:00.000Z" }),
        manualEvidence: validManual,
        rolloutPlan,
        expectedSourceSha: EXPECTED_SHA,
        nowIso: NOW_ISO,
      }).errors
    ).toContain("STALE_EVIDENCE_OVER_24H");
    expect(
      validateEvidenceBundle({
        summary: makeValidSummary({ inspectedAt: "2026-12-18T13:00:00.000Z" }),
        manualEvidence: validManual,
        rolloutPlan,
        expectedSourceSha: EXPECTED_SHA,
        nowIso: NOW_ISO,
      }).errors
    ).toContain("FUTURE_INSPECTED_AT");

    // Missing / duplicate / wrong order or version / invalid check counts
    const baseSummary = makeValidSummary();
    expect(
      validateEvidenceBundle({
        summary: { ...baseSummary, migrations: baseSummary.migrations.slice(0, 22) },
        manualEvidence: validManual,
        rolloutPlan,
        expectedSourceSha: EXPECTED_SHA,
        nowIso: NOW_ISO,
      }).errors
    ).toEqual(expect.arrayContaining(["MIGRATION_COUNT_MISMATCH(22!=23)", "MISSING_MIGRATION_ORDER(23)"]));

    const dupMigs = [...baseSummary.migrations];
    dupMigs[22] = { ...dupMigs[0] };
    expect(
      validateEvidenceBundle({
        summary: { ...baseSummary, migrations: dupMigs },
        manualEvidence: validManual,
        rolloutPlan,
        expectedSourceSha: EXPECTED_SHA,
        nowIso: NOW_ISO,
      }).errors
    ).toEqual(expect.arrayContaining(["DUPLICATE_MIGRATION_ORDER(1)", "MISSING_MIGRATION_ORDER(23)"]));

    const badCountMigs = [...baseSummary.migrations];
    badCountMigs[0] = { ...badCountMigs[0], checksPassed: -1 };
    expect(
      validateEvidenceBundle({
        summary: { ...baseSummary, migrations: badCountMigs },
        manualEvidence: validManual,
        rolloutPlan,
        expectedSourceSha: EXPECTED_SHA,
        nowIso: NOW_ISO,
      }).errors
    ).toContain("INVALID_CHECK_COUNTS(order=1)");

    // connectionMode: none, unknown mode, NOT_VERIFIED, Vercel SSO blocked, wrong build SHA, unsupported schemaVersion
    expect(
      validateEvidenceBundle({
        summary: makeValidSummary({ connectionMode: "none", remoteSchemaState: "NOT_VERIFIED" }),
        manualEvidence: validManual,
        rolloutPlan,
        expectedSourceSha: EXPECTED_SHA,
        nowIso: NOW_ISO,
      }).errors
    ).toEqual(expect.arrayContaining(["REMOTE_SCHEMA_NOT_INSPECTED(NOT_VERIFIED)", "INVALID_CONNECTION_MODE(none)"]));

    expect(
      validateEvidenceBundle({
        summary: makeValidSummary({ schemaVersion: "1", connectionMode: "weird-mode" }),
        manualEvidence: validManual,
        rolloutPlan,
        expectedSourceSha: EXPECTED_SHA,
        nowIso: NOW_ISO,
      }).errors
    ).toEqual(expect.arrayContaining(["UNSUPPORTED_EVIDENCE_SCHEMA_VERSION(1)", "INVALID_CONNECTION_MODE(weird-mode)"]));

    expect(
      validateEvidenceBundle({
        summary: makeValidSummary({
          httpBuildCheck: { status: "BLOCKED_VERCEL_SSO", httpStatus: 302, redirectedToSso: true, buildIdentity: null },
        }),
        manualEvidence: validManual,
        rolloutPlan,
        expectedSourceSha: EXPECTED_SHA,
        nowIso: NOW_ISO,
      }).errors
    ).toContain("BUILD_CHECK_NOT_VERIFIED(BLOCKED_VERCEL_SSO)");

    expect(
      validateEvidenceBundle({
        summary: makeValidSummary({
          httpBuildCheck: { status: "VERIFIED", buildIdentity: { sourceSha: "other-sha", parserSha256: "b".repeat(64) } },
        }),
        manualEvidence: validManual,
        rolloutPlan,
        expectedSourceSha: EXPECTED_SHA,
        nowIso: NOW_ISO,
      }).errors
    ).toContain("DEPLOYED_BUILD_SHA_MISMATCH(other-sha)");

    // Secret-like & PHI-like fields rejected
    expect(
      validateEvidenceBundle({
        summary: makeValidSummary({ serviceRoleKey: "sb_secret_leaked", patientName: "Priya Sharma" }),
        manualEvidence: validManual,
        rolloutPlan,
        expectedSourceSha: EXPECTED_SHA,
        nowIso: NOW_ISO,
      }).errors
    ).toEqual(
      expect.arrayContaining([
        "FORBIDDEN_KEY(summary.serviceRoleKey)",
        "FORBIDDEN_VALUE(summary.serviceRoleKey)",
        "FORBIDDEN_KEY(summary.patientName)",
      ])
    );

    // Incomplete manual dashboard evidence -> REVIEW_REQUIRED, not PLAN_READY_FOR_OWNER_REVIEW
    const pendingManual = createDefaultManualDashboardEvidence(TARGET_PREVIEW_REF);
    const rev = evaluateRolloutDisposition({
      summary: makeValidSummary(),
      manualEvidence: pendingManual,
      rolloutPlan,
      expectedSourceSha: EXPECTED_SHA,
      nowIso: NOW_ISO,
    });
    expect(rev.sanitizedSummary.overallStatus).toBe("REVIEW_REQUIRED");
    expect(rev.sanitizedSummary.hostedExecutionAuthorized).toBe(false);
  });

  it("maps ordinary classifications deterministically and enforces holds/blocks", () => {
    const manual = makeValidManualEvidence();

    // All 23 APPLIED_MATCH + verified manual => PLAN_READY_FOR_OWNER_REVIEW (still hostedExecutionAuthorized: false)
    const allMatch = evaluateRolloutDisposition({
      summary: makeValidSummary(),
      manualEvidence: manual,
      rolloutPlan,
      expectedSourceSha: EXPECTED_SHA,
      nowIso: NOW_ISO,
    });
    expect(allMatch.sanitizedSummary.overallStatus).toBe("PLAN_READY_FOR_OWNER_REVIEW");
    expect(allMatch.sanitizedSummary.hostedExecutionAuthorized).toBe(false);
    expect(allMatch.sanitizedSummary.dispositionCounts.SKIP_VERIFIED).toBe(22);
    expect(allMatch.sanitizedSummary.seedDisposition.disposition).toBe("SEED_VERIFIED");

    // Mixed APPLIED_MATCH + NOT_APPLIED
    const mixedSummary = makeValidSummary();
    mixedSummary.migrations[19].classification = "NOT_APPLIED";
    mixedSummary.migrations[19].inLedger = false;
    mixedSummary.migrations[19].checksPassed = 0;
    mixedSummary.migrations[19].checksFailed = 1;
    mixedSummary.migrations[19].failedChecks = ["policy:realtime.messages:clinic_queue_private_read:missing"];
    syncTotals(mixedSummary);
    const mixed = evaluateRolloutDisposition({
      summary: mixedSummary,
      manualEvidence: manual,
      rolloutPlan,
      expectedSourceSha: EXPECTED_SHA,
      nowIso: NOW_ISO,
    });
    expect(mixed.sanitizedSummary.overallStatus).toBe("PLAN_READY_FOR_OWNER_REVIEW");
    expect(mixed.sanitizedSummary.orderedSchemaCandidates).toEqual([
      { order: 20, file: "supabase/migrations/202612170001_m8_realtime_auth_and_cleanup.sql" },
    ]);

    // APPLIED_UNTRACKED => HOLD_MANUAL_REVIEW + REVIEW_REQUIRED
    const untrackedSummary = makeValidSummary();
    untrackedSummary.migrations[16].classification = "APPLIED_UNTRACKED";
    untrackedSummary.migrations[16].inLedger = false;
    syncTotals(untrackedSummary);
    const untracked = evaluateRolloutDisposition({
      summary: untrackedSummary,
      manualEvidence: manual,
      rolloutPlan,
      expectedSourceSha: EXPECTED_SHA,
      nowIso: NOW_ISO,
    });
    expect(untracked.sanitizedSummary.overallStatus).toBe("REVIEW_REQUIRED");
    expect(untracked.privateReport.migrations[16].disposition).toBe("HOLD_MANUAL_REVIEW");

    // LEDGER_ONLY / PARTIAL_UNTRACKED / APPLIED_DRIFT => BLOCKED
    for (const badClass of ["LEDGER_ONLY", "PARTIAL_UNTRACKED", "APPLIED_DRIFT"]) {
      const s = makeValidSummary();
      s.migrations[17].classification = badClass;
      s.migrations[17].inLedger = badClass !== "PARTIAL_UNTRACKED";
      s.migrations[17].checksFailed = 1;
      s.migrations[17].failedChecks = [
        badClass === "LEDGER_ONLY" ? "table:public.demo_storage_cleanup_queue:missing" : "table:public.demo_storage_cleanup_queue:rls_disabled",
      ];
      syncTotals(s);
      const res = evaluateRolloutDisposition({
        summary: s,
        manualEvidence: manual,
        rolloutPlan,
        expectedSourceSha: EXPECTED_SHA,
        nowIso: NOW_ISO,
      });
      expect(res.sanitizedSummary.overallStatus).toBe("BLOCKED");
    }

    // UNKNOWN => NO_GO + BLOCKED disposition
    const unkSummary = makeValidSummary();
    unkSummary.migrations[17].classification = "UNKNOWN";
    unkSummary.migrations[17].checksPassed = 0;
    unkSummary.migrations[17].checksUnknown = 1;
    unkSummary.migrations[17].unknownChecks = ["INSUFFICIENT_PERMISSION(pg_class)"];
    syncTotals(unkSummary);
    const unkRes = evaluateRolloutDisposition({
      summary: unkSummary,
      manualEvidence: manual,
      rolloutPlan,
      expectedSourceSha: EXPECTED_SHA,
      nowIso: NOW_ISO,
    });
    expect(unkRes.sanitizedSummary.overallStatus).toBe("NO_GO");
    expect(unkRes.privateReport.migrations[17].disposition).toBe("BLOCKED");
  });

  it("enforces the strict 10-condition order-16 / order-23 remediation rule and rejects any deviation", () => {
    const manual = makeValidManualEvidence();

    // Happy remediation path: order 16 APPLIED_DRIFT with exact 2 forbidden grants + order 23 PARTIAL_UNTRACKED with exact same 2 grants
    const remSummary = makeValidSummary();
    remSummary.migrations[15].classification = "APPLIED_DRIFT";
    remSummary.migrations[15].inLedger = true;
    remSummary.migrations[15].checksFailed = 2;
    remSummary.migrations[15].failedChecks = [...EXPECTED_ORDER_16_PRIVILEGE_DRIFT];
    remSummary.migrations[22].classification = "PARTIAL_UNTRACKED";
    remSummary.migrations[22].inLedger = false;
    remSummary.migrations[22].checksFailed = 2;
    remSummary.migrations[22].failedChecks = [...EXPECTED_ORDER_16_PRIVILEGE_DRIFT];
    syncTotals(remSummary);

    const rem = evaluateRolloutDisposition({
      summary: remSummary,
      manualEvidence: manual,
      rolloutPlan,
      expectedSourceSha: EXPECTED_SHA,
      nowIso: NOW_ISO,
    });
    expect(rem.sanitizedSummary.overallStatus).toBe("PLAN_READY_FOR_OWNER_REVIEW");
    expect(rem.sanitizedSummary.orderedRemediationCandidates).toEqual([
      {
        order: 23,
        file: "supabase/migrations/202612180001_revoke_public_consultation_rpc_execute.sql",
        remediatesOrder: 16,
      },
    ]);
    expect(rem.privateReport.migrations[15].classification).toBe("APPLIED_DRIFT");

    // Additional order-16 drift (e.g., PUBLIC grant present or missing service_role) => BLOCKED
    const extraDrift = makeValidSummary();
    extraDrift.migrations[15] = {
      ...remSummary.migrations[15],
      failedChecks: [...EXPECTED_ORDER_16_PRIVILEGE_DRIFT, "fn:public.create_consultation_atomic:forbidden_grant(PUBLIC)"],
      checksFailed: 3,
    };
    extraDrift.migrations[22] = { ...remSummary.migrations[22] };
    syncTotals(extraDrift);
    expect(
      evaluateRolloutDisposition({
        summary: extraDrift,
        manualEvidence: manual,
        rolloutPlan,
        expectedSourceSha: EXPECTED_SHA,
        nowIso: NOW_ISO,
      }).sanitizedSummary.overallStatus
    ).toBe("BLOCKED");

    // Unrelated migration drift blocks remediation
    const unrelatedDrift = structuredClone(remSummary);
    unrelatedDrift.migrations[10].classification = "APPLIED_DRIFT";
    unrelatedDrift.migrations[10].checksFailed = 1;
    unrelatedDrift.migrations[10].failedChecks = ["table:public.safety_alerts:rls_disabled"];
    syncTotals(unrelatedDrift);
    expect(
      evaluateRolloutDisposition({
        summary: unrelatedDrift,
        manualEvidence: manual,
        rolloutPlan,
        expectedSourceSha: EXPECTED_SHA,
        nowIso: NOW_ISO,
      }).sanitizedSummary.overallStatus
    ).toBe("BLOCKED");

    // Missing privilege evidence (unknownChecks) => NO_GO
    const unknownPriv = structuredClone(remSummary);
    unknownPriv.migrations[22].checksUnknown = 1;
    unknownPriv.migrations[22].unknownChecks = ["fn:create_consultation_atomic:privilege_evidence_missing"];
    expect(
      evaluateRolloutDisposition({
        summary: unknownPriv,
        manualEvidence: manual,
        rolloutPlan,
        expectedSourceSha: EXPECTED_SHA,
        nowIso: NOW_ISO,
      }).sanitizedSummary.overallStatus
    ).toBe("NO_GO");
  });

  it("handles all 5 order-15 seed outcomes separately from schema candidates", () => {
    const manual = makeValidManualEvidence();

    const absentSeed = makeValidSummary({ seedStatus: "SEED_ABSENT" });
    absentSeed.migrations[14].classification = "NOT_APPLIED";
    absentSeed.migrations[14].inLedger = false;
    syncTotals(absentSeed);
    const rAbsent = evaluateRolloutDisposition({
      summary: absentSeed,
      manualEvidence: manual,
      rolloutPlan,
      expectedSourceSha: EXPECTED_SHA,
      nowIso: NOW_ISO,
    });
    expect(rAbsent.sanitizedSummary.seedDisposition.disposition).toBe("SEED_CANDIDATE");
    expect(rAbsent.sanitizedSummary.seedDisposition.requiresAuthLink).toBe(true);
    expect(rAbsent.sanitizedSummary.orderedSchemaCandidates).toEqual([]);

    const completeUntracked = makeValidSummary({ seedStatus: "SEED_COMPLETE" });
    completeUntracked.migrations[14].classification = "APPLIED_UNTRACKED";
    completeUntracked.migrations[14].inLedger = false;
    syncTotals(completeUntracked);
    const rUntracked = evaluateRolloutDisposition({
      summary: completeUntracked,
      manualEvidence: manual,
      rolloutPlan,
      expectedSourceSha: EXPECTED_SHA,
      nowIso: NOW_ISO,
    });
    expect(rUntracked.sanitizedSummary.seedDisposition.disposition).toBe("HOLD_MANUAL_REVIEW");
    expect(rUntracked.sanitizedSummary.overallStatus).toBe("REVIEW_REQUIRED");

    for (const badSeed of ["SEED_PARTIAL", "SEED_UNEXPECTED", "INSUFFICIENT_EVIDENCE"]) {
      const s = makeValidSummary({ seedStatus: badSeed });
      const r = evaluateRolloutDisposition({
        summary: s,
        manualEvidence: manual,
        rolloutPlan,
        expectedSourceSha: EXPECTED_SHA,
        nowIso: NOW_ISO,
      });
      expect(r.sanitizedSummary.seedDisposition.disposition).toBe("BLOCKED");
      expect(r.sanitizedSummary.overallStatus).toBe("BLOCKED");
    }
  });

  it("is byte-identical deterministic, rejects mutation CLI flags, and keeps SQL preflight/postflight read-only", () => {
    const summaryA = makeValidSummary();
    const summaryB = JSON.parse(
      JSON.stringify({
        goNoGoStatus: summaryA.goNoGoStatus,
        unresolvedChecks: summaryA.unresolvedChecks,
        httpBuildCheck: summaryA.httpBuildCheck,
        seedStatus: summaryA.seedStatus,
        storageMetadata: summaryA.storageMetadata,
        securitySummary: summaryA.securitySummary,
        migrations: [...summaryA.migrations].reverse(),
        classificationTotals: summaryA.classificationTotals,
        inspectedAt: summaryA.inspectedAt,
        remoteSchemaState: summaryA.remoteSchemaState,
        ledgerStatus: summaryA.ledgerStatus,
        connectionMode: summaryA.connectionMode,
        targetProjectRef: summaryA.targetProjectRef,
        sourceSha: summaryA.sourceSha,
        schemaVersion: summaryA.schemaVersion,
      })
    );
    const manual = makeValidManualEvidence();
    const outA = evaluateRolloutDisposition({ summary: summaryA, manualEvidence: manual, rolloutPlan, expectedSourceSha: EXPECTED_SHA, nowIso: NOW_ISO });
    const outB = evaluateRolloutDisposition({ summary: summaryB, manualEvidence: manual, rolloutPlan, expectedSourceSha: EXPECTED_SHA, nowIso: NOW_ISO });
    expect(JSON.stringify(outA)).toBe(JSON.stringify(outB));

    // Zero remote client / fetch imports in pure planner
    const plannerSrc = readFileSync(path.join(process.cwd(), "scripts/rollout-disposition.mjs"), "utf8");
    expect(plannerSrc).not.toMatch(/createClient|from\s+["']pg["']|@supabase\/supabase-js|fetch\(/);

    // Rejects mutation flags
    for (const badFlag of ["--apply", "--execute", "--migrate", "--seed", "--push", "--deploy"]) {
      expect(() => parsePlannerCliArgs([badFlag])).toThrow(/FORBIDDEN_MUTATION_FLAG/);
    }

    // Dry-run without evidence returns NO_GO
    const noEvidence = evaluateRolloutDisposition({
      summary: null,
      manualEvidence: createDefaultManualDashboardEvidence(),
      rolloutPlan,
      expectedSourceSha: EXPECTED_SHA,
      nowIso: NOW_ISO,
    });
    expect(noEvidence.sanitizedSummary.overallStatus).toBe("NO_GO");
    expect(noEvidence.sanitizedSummary.hostedExecutionAuthorized).toBe(false);

    // Read-only boundaries on preflight & postflight SQL
    for (const rel of [
      "scripts/optional-rollout-preflight.sql",
      "scripts/optional-rollout-postflight.sql",
      "scripts/optional-preservation-snapshot.sql",
    ]) {
      const sqlText = readFileSync(path.join(process.cwd(), rel), "utf8");
      expect(sqlText).toMatch(/BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;/);
      expect(sqlText).toMatch(/SET LOCAL statement_timeout/);
      expect(sqlText).toMatch(/ROLLBACK;\s*$/);
      expect(sqlText).not.toMatch(/\b(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|TRUNCATE|GRANT|REVOKE)\b/i);
    }
    const postflightSql = readFileSync(path.join(process.cwd(), "scripts/optional-rollout-postflight.sql"), "utf8");
    expect(postflightSql).toContain("create_consultation_atomic");
    expect(postflightSql).toContain("aclexplode");
  });

  it("enforces M8.5A.1 evidence consistency, security summary, manual SHA/OAuth rules, and provenance guards", () => {
    const manual = makeValidManualEvidence();

    // Contradictory APPLIED_MATCH with failed checks or inLedger: false
    const badMatch = makeValidSummary();
    badMatch.migrations[0].inLedger = false;
    expect(
      validateEvidenceBundle({ summary: badMatch, manualEvidence: manual, rolloutPlan, expectedSourceSha: EXPECTED_SHA, nowIso: NOW_ISO }).errors
    ).toContain("CONTRADICTORY_APPLIED_MATCH_LEDGER(order=1)");

    const badMatchChecks = makeValidSummary();
    badMatchChecks.migrations[0].failedChecks = ["table:public.users:missing"];
    badMatchChecks.migrations[0].checksFailed = 1;
    expect(
      validateEvidenceBundle({ summary: badMatchChecks, manualEvidence: manual, rolloutPlan, expectedSourceSha: EXPECTED_SHA, nowIso: NOW_ISO }).errors
    ).toContain("CONTRADICTORY_APPLIED_MATCH_CHECKS(order=1)");

    // NOT_APPLIED with inLedger: true, APPLIED_UNTRACKED with inLedger: true, count/array mismatch, duplicate check IDs
    const badNotApplied = makeValidSummary();
    badNotApplied.migrations[1].classification = "NOT_APPLIED";
    badNotApplied.migrations[1].inLedger = true;
    syncTotals(badNotApplied);
    expect(
      validateEvidenceBundle({ summary: badNotApplied, manualEvidence: manual, rolloutPlan, expectedSourceSha: EXPECTED_SHA, nowIso: NOW_ISO }).errors
    ).toContain("CONTRADICTORY_NOT_APPLIED_LEDGER(order=2)");

    const dupChecks = makeValidSummary();
    dupChecks.migrations[2].classification = "APPLIED_DRIFT";
    dupChecks.migrations[2].checksFailed = 2;
    dupChecks.migrations[2].failedChecks = ["fn:a:missing", "fn:a:missing"];
    syncTotals(dupChecks);
    expect(
      validateEvidenceBundle({ summary: dupChecks, manualEvidence: manual, rolloutPlan, expectedSourceSha: EXPECTED_SHA, nowIso: NOW_ISO }).errors
    ).toContain("DUPLICATE_FAILED_CHECKS_ENTRY(order=3:fn:a:missing)");

    // Contradictory classificationTotals, missing securitySummary, non-empty unresolvedChecks, non-GO status
    const badTotals = makeValidSummary();
    badTotals.classificationTotals.APPLIED_MATCH = 22;
    expect(
      validateEvidenceBundle({ summary: badTotals, manualEvidence: manual, rolloutPlan, expectedSourceSha: EXPECTED_SHA, nowIso: NOW_ISO }).errors
    ).toEqual(expect.arrayContaining(["CLASSIFICATION_TOTAL_MISMATCH(APPLIED_MATCH:22!=23)", "CLASSIFICATION_TOTAL_SUM_MISMATCH(22!=23)"]));

    const missingSec = makeValidSummary({ securitySummary: null, unresolvedChecks: ["Pending check"], goNoGoStatus: "NO_GO" });
    expect(
      validateEvidenceBundle({ summary: missingSec, manualEvidence: manual, rolloutPlan, expectedSourceSha: EXPECTED_SHA, nowIso: NOW_ISO }).errors
    ).toEqual(expect.arrayContaining(["MISSING_SECURITY_SUMMARY", "NON_EMPTY_OR_MISSING_UNRESOLVED_CHECKS", "RECONCILIATION_NOT_READY(NO_GO)"]));

    // Seed state/classification mismatch
    const badSeedCombo = makeValidSummary({ seedStatus: "SEED_ABSENT" });
    expect(
      validateEvidenceBundle({ summary: badSeedCombo, manualEvidence: manual, rolloutPlan, expectedSourceSha: EXPECTED_SHA, nowIso: NOW_ISO }).errors
    ).toContain("SEED_CLASSIFICATION_MISMATCH(SEED_ABSENT_WITH_APPLIED)");

    // Manual dashboard rules: missing observedSha, mismatched observedSha, invalid NOT_APPLICABLE_DISABLED, missing OAuth reason
    const noObservedSha = makeValidManualEvidence();
    noObservedSha.checks.deployedPreviewCommitIdentityVerified = { status: "VERIFIED", verifiedAt: NOW_ISO } as never;
    expect(
      validateEvidenceBundle({ summary: makeValidSummary(), manualEvidence: noObservedSha, rolloutPlan, expectedSourceSha: EXPECTED_SHA, nowIso: NOW_ISO }).errors
    ).toContain("MISSING_OR_INVALID_MANUAL_OBSERVED_SHA");

    const badOAuth = makeValidManualEvidence();
    badOAuth.checks.vercelPreviewEnvVarsVerified = { status: "NOT_APPLICABLE_DISABLED", verifiedAt: NOW_ISO } as never;
    badOAuth.checks.googleOAuthConfigVerified = { status: "NOT_APPLICABLE_DISABLED", verifiedAt: NOW_ISO } as never;
    expect(
      validateEvidenceBundle({ summary: makeValidSummary(), manualEvidence: badOAuth, rolloutPlan, expectedSourceSha: EXPECTED_SHA, nowIso: NOW_ISO }).errors
    ).toEqual(expect.arrayContaining(["INVALID_NOT_APPLICABLE_STATUS(vercelPreviewEnvVarsVerified)", "MISSING_OAUTH_NOT_APPLICABLE_REASON"]));

    // Provenance guards: reject --source-sha override, reject path outside repository, verify authoritative plan
    expect(() => parsePlannerCliArgs(["--source-sha=deadbeef"])).toThrow(/FORBIDDEN_SOURCE_SHA_OVERRIDE/);
    expect(() => resolveSafeRepoPath(process.cwd(), "../outside.json")).toThrow(/PATH_OUTSIDE_REPOSITORY/);
    const prov = verifyRolloutProvenance(process.cwd());
    expect(prov.headSha).toMatch(/^[a-f0-9]{40}$/);
    expect(prov.rolloutPlan.forwardMigrationCount).toBe(23);
  });

  it("handles ABSENT vs PRESENT vs UNREADABLE ledgerStatus and authenticated SSO /api/build evidence", () => {
    const manual = makeValidManualEvidence();
    manual.checks.deployedPreviewCommitIdentityVerified = {
      status: "VERIFIED",
      verifiedAt: NOW_ISO,
      origin: "https://cliniqplus.vercel.app",
      path: "/api/build",
      httpStatus: 200,
      method: "authenticated_browser",
      observedSha: EXPECTED_SHA,
      parserSha256: "b".repeat(64),
    } as never;

    // ABSENT ledger with inLedger: null for APPLIED_UNTRACKED + NOT_APPLIED + BLOCKED_VERCEL_SSO satisfied by browser proof
    const absentSummary = makeValidSummary({
      ledgerStatus: "ABSENT",
      httpBuildCheck: { status: "BLOCKED_VERCEL_SSO", httpStatus: 302, redirectedToSso: true, buildIdentity: null },
      unresolvedChecks: ["Hosted /api/build check: BLOCKED_VERCEL_SSO"],
      goNoGoStatus: "NO_GO",
    });
    for (const m of absentSummary.migrations) {
      m.inLedger = null as never;
      if (m.order <= 15) {
        m.classification = "APPLIED_UNTRACKED";
      } else {
        m.classification = "NOT_APPLIED";
        m.checksPassed = 0;
        m.checksFailed = 1;
        m.failedChecks = [`fn:order_${m.order}:missing`];
      }
    }
    syncTotals(absentSummary);

    const res = evaluateRolloutDisposition({
      summary: absentSummary,
      manualEvidence: manual,
      rolloutPlan,
      expectedSourceSha: EXPECTED_SHA,
      nowIso: NOW_ISO,
    });
    expect(res.sanitizedSummary.validationErrors).toEqual([]);
    expect(res.sanitizedSummary.overallStatus).toBe("REVIEW_REQUIRED");
    expect(res.sanitizedSummary.hostedExecutionAuthorized).toBe(false);

    // ABSENT ledger still rejects APPLIED_MATCH / APPLIED_DRIFT / LEDGER_ONLY
    const badAbsentMatch = structuredClone(absentSummary);
    badAbsentMatch.migrations[0].classification = "APPLIED_MATCH";
    badAbsentMatch.migrations[0].inLedger = true;
    syncTotals(badAbsentMatch);
    expect(
      validateEvidenceBundle({ summary: badAbsentMatch, manualEvidence: manual, rolloutPlan, expectedSourceSha: EXPECTED_SHA, nowIso: NOW_ISO }).errors
    ).toContain("CONTRADICTORY_APPLIED_MATCH_LEDGER(order=1)");

    // UNREADABLE ledger is always rejected
    const unreadable = makeValidSummary({ ledgerStatus: "UNREADABLE" });
    expect(
      validateEvidenceBundle({ summary: unreadable, manualEvidence: manual, rolloutPlan, expectedSourceSha: EXPECTED_SHA, nowIso: NOW_ISO }).errors
    ).toContain("LEDGER_NOT_INSPECTABLE(UNREADABLE)");

    // Manual browser observation NEVER overrides an HTTP 200 with a mismatched SHA
    const wrongHttp200 = makeValidSummary({
      httpBuildCheck: { status: "VERIFIED", httpStatus: 200, redirectedToSso: false, buildIdentity: { sourceSha: "c".repeat(40), parserSha256: "b".repeat(64) } },
    });
    expect(
      validateEvidenceBundle({ summary: wrongHttp200, manualEvidence: manual, rolloutPlan, expectedSourceSha: EXPECTED_SHA, nowIso: NOW_ISO }).errors
    ).toContain(`DEPLOYED_BUILD_SHA_MISMATCH(${"c".repeat(40)})`);
  });

  it("flows exact order-13 predecessor through classify -> sanitizedSummary -> validateEvidenceBundle -> evaluateRolloutDisposition while rejecting arbitrary drift", () => {
    const manual = makeValidManualEvidence();
    const detected = {
      tables: [],
      columns: [],
      constraints: [
        { schema: "public", table: "speech_operations", name: "speech_operations_duration_ms_check", contype: "c", confdeltype: " ", validated: true, definition: "CHECK (duration_ms <= 60000)" },
        { schema: "public", table: "speech_operations", name: "speech_operations_byte_count_check", contype: "c", confdeltype: " ", validated: true, definition: "CHECK (byte_count <= 1920044)" },
      ],
      indexes: [],
      triggers: [],
      policies: [],
      functions: [
        { schema: "public", name: "speech_stream_mark", identityArgs: "oid uuid", securityDefiner: true, proconfig: ["search_path=public, pg_temp"], executeRoles: ["service_role"], semanticFlags: { hasPredecessor60sMark: true, hasExtended180sMark: false, hasMsLeaseInterval: false } },
        { schema: "public", name: "speech_stream_receipt", identityArgs: "oid uuid, sha text, pcm_bytes integer, transcript text, request_id text, raw jsonb", securityDefiner: true, proconfig: ["search_path=public, pg_temp"], executeRoles: ["service_role"], semanticFlags: { hasPredecessor1920kReceipt: true, hasExtended5760kReceipt: false } },
      ],
      tableGrants: {},
      extensions: [],
      seedEvidence: { status: "INSPECTED", workspaceExists: true, workspaceIsDemo: true, usersMatched: 11, patientsMatched: 6, consultationsMatched: 6, emrVersionsMatched: 4, prescriptionsMatched: 3, documentsMatched: 2, familyMembersMatched: 6, tariffPresent: true, nonDemoConflictCount: 0 },
      permissionErrors: [],
    };

    const classified = classifyForwardMigrations(rolloutPlan, null, detected, "ABSENT");
    const order13 = classified.find((m) => m.order === 13)!;
    expect(order13.classification).toBe("NOT_APPLIED");
    expect(order13.predecessorStateVerified).toBe(true);
    expect(order13.failedChecks).toHaveLength(5);

    const summary = buildSanitizedReconciliationSummary({
      status: "INSPECTED",
      sourceSha: EXPECTED_SHA,
      inspectedAt: "2026-12-18T11:00:00.000Z",
      targetProjectRef: TARGET_PREVIEW_REF,
      databaseMeta: { hasMigrationLedger: false },
      databaseCheck: { connectionMode: "supabase-session-pooler", ledgerStatus: "ABSENT" },
      httpBuildCheck: { status: "VERIFIED", httpStatus: 200, redirectedToSso: false, buildIdentity: { sourceSha: EXPECTED_SHA, parserSha256: "b".repeat(64) } },
      migrations: classified.map((m) =>
        m.order === 13
          ? m
          : m.order <= 15
            ? { ...m, classification: "APPLIED_UNTRACKED", checksPassed: 1, checksFailed: 0, checksUnknown: 0, failedChecks: [], unknownChecks: [] }
            : { ...m, classification: "NOT_APPLIED", checksPassed: 0, checksFailed: 1, checksUnknown: 0, failedChecks: [`fn:order_${m.order}:missing`], unknownChecks: [] }
      ),
      securityAudit: { tablesMissingRls: [], realtimeMessagesRls: true, realtimePolicies: [{}], securityDefinerMissingSearchPath: [], permissivePolicies: [], buckets: [] },
    });

    const validation = validateEvidenceBundle({ summary, manualEvidence: manual, rolloutPlan, expectedSourceSha: EXPECTED_SHA, nowIso: NOW_ISO });
    expect(validation.errors).toEqual([]);

    const disp = evaluateRolloutDisposition({ summary, manualEvidence: manual, rolloutPlan, expectedSourceSha: EXPECTED_SHA, nowIso: NOW_ISO });
    const disp13 = disp.privateReport.migrations.find((m) => m.order === 13)!;
    expect(disp13.disposition).toBe("APPLY_CANDIDATE");
    expect(disp13.failedChecks).toHaveLength(5);

    // Arbitrary semantic_drift without predecessorStateVerified is still rejected
    const forgedSummary = structuredClone(summary);
    forgedSummary.migrations[12].predecessorStateVerified = false;
    expect(
      validateEvidenceBundle({ summary: forgedSummary, manualEvidence: manual, rolloutPlan, expectedSourceSha: EXPECTED_SHA, nowIso: NOW_ISO }).errors
    ).toContain("CONTRADICTORY_NOT_APPLIED_DRIFT(order=13)");
    expect(FORWARD_MIGRATION_PROBES).toHaveLength(23);
  });
});
