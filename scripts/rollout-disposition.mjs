// Pure, deterministic, fail-closed rollout disposition engine (M8.5A).
// Zero database clients, zero HTTP requests, zero Supabase imports, zero execution capability.

export const EVIDENCE_SCHEMA_VERSION = "2";
export const MANUAL_EVIDENCE_SCHEMA_VERSION = "1";
export const DISPOSITION_SCHEMA_VERSION = "1";
export const TARGET_PREVIEW_REF = "vjlbulywfkixfdsibqgc";
export const MAX_EVIDENCE_AGE_MS = 24 * 60 * 60 * 1000;
export const FUTURE_CLOCK_SKEW_MS = 60 * 1000;

export const ALLOWED_CONNECTION_MODES = new Set([
  "supabase-direct-session",
  "supabase-session-pooler",
]);

export const VALID_CLASSIFICATIONS = new Set([
  "APPLIED_MATCH",
  "NOT_APPLIED",
  "APPLIED_DRIFT",
  "PARTIAL_UNTRACKED",
  "APPLIED_UNTRACKED",
  "LEDGER_ONLY",
  "UNKNOWN",
]);

export const CREATE_CONSULTATION_ATOMIC_SIG =
  "public.create_consultation_atomic(uuid,uuid,uuid,text,text,text,uuid,text,jsonb,uuid,text,text,timestamptz,text)";

export const EXPECTED_ORDER_16_PRIVILEGE_DRIFT = [
  `fn:${CREATE_CONSULTATION_ATOMIC_SIG}:forbidden_grant(anon)`,
  `fn:${CREATE_CONSULTATION_ATOMIC_SIG}:forbidden_grant(authenticated)`,
].sort();

export const REQUIRED_MANUAL_CHECKS = [
  "supabaseProjectIdentityVerified",
  "supabaseRealtimePublicAccessDisabled",
  "googleOAuthConfigVerified",
  "vercelDeploymentProtectionVerified",
  "vercelPreviewEnvVarsVerified",
  "deployedPreviewCommitIdentityVerified",
];

const FORBIDDEN_KEY_RE =
  /^(password|secret|token|service_role|serviceRole|serviceRoleKey|anonKey|apiKey|databaseUrl|connectionString|oauthClientSecret|clientSecret|cookie|jwt|authorization|patientName|patientEmail|patientPhone|dob|chiefComplaint|transcript|clinicalNote|ssn|aadhaar|rawRecords?|prosrc)$/i;

const FORBIDDEN_VALUE_PATTERNS = [
  /postgres(?:ql)?:\/\//i,
  /\bBearer\s+[A-Za-z0-9._-]+/i,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\./,
  /\bsb_secret_[A-Za-z0-9_-]+/,
  /\bsbp_[A-Za-z0-9_-]+/,
  /\bgsk_[A-Za-z0-9_-]+/,
  /\bdb\.[a-z0-9]+\.supabase\.co\b/i,
  /\.pooler\.supabase\.com\b/i,
];

export function createDefaultManualDashboardEvidence(targetProjectRef = TARGET_PREVIEW_REF) {
  return {
    schemaVersion: MANUAL_EVIDENCE_SCHEMA_VERSION,
    targetProjectRef,
    checks: {
      supabaseProjectIdentityVerified: { status: "UNKNOWN", verifiedAt: null },
      supabaseRealtimePublicAccessDisabled: { status: "UNKNOWN", verifiedAt: null },
      googleOAuthConfigVerified: { status: "UNKNOWN", verifiedAt: null },
      vercelDeploymentProtectionVerified: { status: "UNKNOWN", verifiedAt: null },
      vercelPreviewEnvVarsVerified: { status: "UNKNOWN", verifiedAt: null },
      deployedPreviewCommitIdentityVerified: { status: "UNKNOWN", verifiedAt: null, observedSha: null },
    },
  };
}

export function scanForForbiddenContent(value, currentPath = "$", findings = []) {
  if (value === null || value === undefined) return findings;
  if (typeof value === "string") {
    for (const pat of FORBIDDEN_VALUE_PATTERNS) {
      if (pat.test(value)) {
        findings.push(`FORBIDDEN_VALUE(${currentPath})`);
        break;
      }
    }
    return findings;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      scanForForbiddenContent(value[i], `${currentPath}[${i}]`, findings);
    }
    return findings;
  }
  if (typeof value === "object") {
    for (const key of Object.keys(value).sort()) {
      if (FORBIDDEN_KEY_RE.test(key)) {
        findings.push(`FORBIDDEN_KEY(${currentPath}.${key})`);
      }
      scanForForbiddenContent(value[key], `${currentPath}.${key}`, findings);
    }
  }
  return findings;
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function parseIsoMs(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function sortedStrings(arr) {
  return arr ? [...arr].map(String).sort() : [];
}

function arraysEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Validates both the sanitized reconciliation summary and manual owner dashboard evidence.
 * @param {{ summary: Record<string, any> | null; manualEvidence?: Record<string, any> | null; rolloutPlan: Record<string, any>; expectedSourceSha?: string | null; nowIso?: string }} input
 */
export function validateEvidenceBundle({
  summary,
  manualEvidence = null,
  rolloutPlan,
  expectedSourceSha,
  nowIso = new Date().toISOString(),
}) {
  const errors = [];
  const manualPending = [];
  const nowMs = parseIsoMs(nowIso) ?? Date.now();

  if (!isPlainObject(rolloutPlan) || !Array.isArray(rolloutPlan.executionOrder)) {
    errors.push("INVALID_ROLLOUT_PLAN");
    return { valid: false, errors, manualValid: false, manualPending };
  }

  if (!isPlainObject(summary)) {
    errors.push("MISSING_OR_INVALID_SUMMARY");
    return { valid: false, errors, manualValid: false, manualPending };
  }

  const secretFindings = [
    ...scanForForbiddenContent(summary, "summary"),
    ...(manualEvidence ? scanForForbiddenContent(manualEvidence, "manualEvidence") : []),
  ];
  if (secretFindings.length > 0) {
    errors.push(...secretFindings);
  }

  if (summary.schemaVersion !== EVIDENCE_SCHEMA_VERSION) {
    errors.push(`UNSUPPORTED_EVIDENCE_SCHEMA_VERSION(${String(summary.schemaVersion ?? "missing")})`);
  }

  if (summary.targetProjectRef !== TARGET_PREVIEW_REF) {
    errors.push(`TARGET_PROJECT_MISMATCH(${String(summary.targetProjectRef ?? "missing")})`);
  }

  if (!expectedSourceSha || summary.sourceSha !== expectedSourceSha) {
    errors.push(`SOURCE_SHA_MISMATCH(${String(summary.sourceSha ?? "missing")}!=${String(expectedSourceSha ?? "missing")})`);
  }

  const inspectedMs = parseIsoMs(summary.inspectedAt);
  if (inspectedMs === null) {
    errors.push("INVALID_INSPECTED_AT");
  } else if (inspectedMs > nowMs + FUTURE_CLOCK_SKEW_MS) {
    errors.push("FUTURE_INSPECTED_AT");
  } else if (nowMs - inspectedMs > MAX_EVIDENCE_AGE_MS) {
    errors.push("STALE_EVIDENCE_OVER_24H");
  }

  if (summary.remoteSchemaState === "NOT_VERIFIED") {
    errors.push("REMOTE_SCHEMA_NOT_VERIFIED");
  }

  if (!ALLOWED_CONNECTION_MODES.has(summary.connectionMode)) {
    errors.push(`INVALID_CONNECTION_MODE(${String(summary.connectionMode ?? "missing")})`);
  }

  if (summary.httpBuildCheck?.status !== "VERIFIED") {
    errors.push(`BUILD_CHECK_NOT_VERIFIED(${String(summary.httpBuildCheck?.status ?? "missing")})`);
  } else if (
    !summary.httpBuildCheck?.buildIdentity?.commit ||
    summary.httpBuildCheck.buildIdentity.commit !== expectedSourceSha
  ) {
    errors.push(
      `DEPLOYED_BUILD_SHA_MISMATCH(${String(summary.httpBuildCheck?.buildIdentity?.commit ?? "missing")})`
    );
  }

  const expectedOrder = rolloutPlan.executionOrder;
  const migrations = Array.isArray(summary.migrations) ? summary.migrations : null;
  if (!migrations) {
    errors.push("MISSING_MIGRATIONS_LIST");
  } else {
    if (migrations.length !== expectedOrder.length) {
      errors.push(`MIGRATION_COUNT_MISMATCH(${migrations.length}!=${expectedOrder.length})`);
    }
    const seenOrders = new Set();
    const seenFiles = new Set();
    const expectedByOrder = new Map(expectedOrder.map((m) => [m.order, m]));

    for (const m of migrations) {
      if (!isPlainObject(m) || typeof m.order !== "number") {
        errors.push("INVALID_MIGRATION_ENTRY");
        continue;
      }
      if (seenOrders.has(m.order)) {
        errors.push(`DUPLICATE_MIGRATION_ORDER(${m.order})`);
      }
      seenOrders.add(m.order);
      if (seenFiles.has(m.file)) {
        errors.push(`DUPLICATE_MIGRATION_FILE(${m.file})`);
      }
      seenFiles.add(m.file);

      const exp = expectedByOrder.get(m.order);
      if (!exp) {
        errors.push(`UNEXPECTED_MIGRATION_ORDER(${m.order})`);
        continue;
      }
      if (m.file !== exp.file) {
        errors.push(`MIGRATION_PATH_MISMATCH(order=${m.order})`);
      }
      const expVersion = exp.file.split("/").pop()?.split("_")[0];
      if (m.version !== expVersion) {
        errors.push(`MIGRATION_VERSION_MISMATCH(order=${m.order})`);
      }
      if (!VALID_CLASSIFICATIONS.has(m.classification)) {
        errors.push(`INVALID_CLASSIFICATION(order=${m.order}:${String(m.classification)})`);
      }
      if (m.classification === "UNKNOWN") {
        errors.push(`UNKNOWN_CLASSIFICATION(order=${m.order})`);
      }
      const passed = m.checksPassed;
      const failed = m.checksFailed;
      const unk = m.checksUnknown;
      if (
        !Number.isInteger(passed) || passed < 0 ||
        !Number.isInteger(failed) || failed < 0 ||
        !Number.isInteger(unk) || unk < 0 ||
        passed + failed + unk === 0
      ) {
        errors.push(`INVALID_CHECK_COUNTS(order=${m.order})`);
      }
      if ((unk ?? 0) > 0 || (Array.isArray(m.unknownChecks) && m.unknownChecks.length > 0)) {
        errors.push(`UNRESOLVED_UNKNOWN_CHECKS(order=${m.order})`);
      }
    }

    for (const exp of expectedOrder) {
      if (!seenOrders.has(exp.order)) {
        errors.push(`MISSING_MIGRATION_ORDER(${exp.order})`);
      }
    }
  }

  // Validate manual dashboard evidence separately
  if (!isPlainObject(manualEvidence)) {
    manualPending.push("MISSING_MANUAL_DASHBOARD_EVIDENCE");
  } else {
    if (manualEvidence.schemaVersion !== MANUAL_EVIDENCE_SCHEMA_VERSION) {
      errors.push(`UNSUPPORTED_MANUAL_EVIDENCE_VERSION(${String(manualEvidence.schemaVersion ?? "missing")})`);
    }
    if (manualEvidence.targetProjectRef !== TARGET_PREVIEW_REF) {
      errors.push(`MANUAL_EVIDENCE_PROJECT_MISMATCH(${String(manualEvidence.targetProjectRef ?? "missing")})`);
    }
    const checks = isPlainObject(manualEvidence.checks) ? manualEvidence.checks : {};
    for (const key of REQUIRED_MANUAL_CHECKS) {
      const entry = checks[key];
      if (!isPlainObject(entry)) {
        manualPending.push(`MANUAL_CHECK_MISSING(${key})`);
        continue;
      }
      if (key === "googleOAuthConfigVerified" && entry.status === "NOT_APPLICABLE_DISABLED") {
        continue;
      }
      if (entry.status === "FAILED") {
        errors.push(`MANUAL_CHECK_FAILED(${key})`);
        continue;
      }
      if (entry.status !== "VERIFIED") {
        manualPending.push(`MANUAL_CHECK_${String(entry.status ?? "UNKNOWN")}(${key})`);
        continue;
      }
      const vMs = parseIsoMs(entry.verifiedAt);
      if (vMs === null || vMs > nowMs + FUTURE_CLOCK_SKEW_MS || nowMs - vMs > MAX_EVIDENCE_AGE_MS) {
        manualPending.push(`MANUAL_CHECK_STALE_OR_INVALID_TIMESTAMP(${key})`);
      }
      if (
        key === "deployedPreviewCommitIdentityVerified" &&
        entry.observedSha &&
        entry.observedSha !== expectedSourceSha
      ) {
        errors.push(`MANUAL_DEPLOYED_SHA_MISMATCH(${entry.observedSha})`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors: sortedStrings(new Set(errors)),
    manualValid: manualPending.length === 0 && errors.length === 0,
    manualPending: sortedStrings(new Set(manualPending)),
  };
}

function canRemediateOrder16ViaOrder23(migrationsByOrder, seedDisposition) {
  const m16 = migrationsByOrder.get(16);
  const m23 = migrationsByOrder.get(23);
  if (!m16 || !m23) return { eligible: false, reason: "Order 16 or 23 evidence missing." };

  if (m16.classification !== "APPLIED_DRIFT" || m16.inLedger !== true) {
    return { eligible: false, reason: "Order 16 is not APPLIED_DRIFT with an existing ledger entry." };
  }
  if ((m16.checksUnknown ?? 0) > 0 || (m16.unknownChecks?.length ?? 0) > 0) {
    return { eligible: false, reason: "Order 16 has unknown privilege checks." };
  }
  const m16Failed = sortedStrings(m16.failedChecks);
  if (!arraysEqual(m16Failed, EXPECTED_ORDER_16_PRIVILEGE_DRIFT)) {
    return { eligible: false, reason: "Order 16 has drift beyond the exact anon/authenticated EXECUTE grants." };
  }

  if (m23.inLedger !== false || m23.classification !== "PARTIAL_UNTRACKED") {
    return { eligible: false, reason: "Order 23 is not in the expected pre-remediation PARTIAL_UNTRACKED state." };
  }
  if ((m23.checksUnknown ?? 0) > 0 || (m23.unknownChecks?.length ?? 0) > 0) {
    return { eligible: false, reason: "Order 23 has unknown privilege checks." };
  }
  const m23Failed = sortedStrings(m23.failedChecks);
  if (!arraysEqual(m23Failed, EXPECTED_ORDER_16_PRIVILEGE_DRIFT)) {
    return { eligible: false, reason: "Order 23 shows unexpected function/grant/definition drift." };
  }

  if (seedDisposition === "BLOCKED" || seedDisposition === "HOLD_MANUAL_REVIEW") {
    return { eligible: false, reason: `Order 15 seed disposition (${seedDisposition}) blocks automatic remediation sequencing.` };
  }

  for (const [order, m] of migrationsByOrder.entries()) {
    if (order === 15 || order === 16 || order === 23) continue;
    if (
      m.classification === "APPLIED_DRIFT" ||
      m.classification === "PARTIAL_UNTRACKED" ||
      m.classification === "LEDGER_ONLY" ||
      m.classification === "UNKNOWN" ||
      m.classification === "APPLIED_UNTRACKED"
    ) {
      return { eligible: false, reason: `Unrelated migration order ${order} (${m.classification}) blocks remediation.` };
    }
  }

  return { eligible: true, reason: "Order 16 has exact known anon/authenticated EXECUTE drift; order 23 closes it cleanly." };
}

function evaluateSeedDisposition(seedStatus, m15) {
  const inLedger = m15?.inLedger === true;
  if (seedStatus === "SEED_ABSENT" && !inLedger) {
    return {
      disposition: "SEED_CANDIDATE",
      reason: "Synthetic seed rows absent and order 15 absent from ledger; run separately after schema rollout and link Auth via npm run seed:demo.",
      requiresAuthLink: true,
    };
  }
  if (seedStatus === "SEED_COMPLETE" && inLedger) {
    return {
      disposition: "SEED_VERIFIED",
      reason: "Synthetic seed baseline verified and recorded in migration ledger; do not rerun.",
      requiresAuthLink: false,
    };
  }
  if (seedStatus === "SEED_COMPLETE" && !inLedger) {
    return {
      disposition: "HOLD_MANUAL_REVIEW",
      reason: "Synthetic seed rows are complete in DB but order 15 is missing from schema_migrations; owner review required (never rerun automatically).",
      requiresAuthLink: false,
    };
  }
  return {
    disposition: "BLOCKED",
    reason: `Seed state ${String(seedStatus ?? "UNKNOWN")} requires manual inspection before rollout.`,
    requiresAuthLink: false,
  };
}

/**
 * Pure deterministic planner: converts validated evidence + manifest into migration dispositions.
 * @param {{ summary: Record<string, any> | null; manualEvidence?: Record<string, any> | null; rolloutPlan: Record<string, any>; expectedSourceSha?: string | null; nowIso?: string }} input
 */
export function evaluateRolloutDisposition({
  summary,
  manualEvidence = null,
  rolloutPlan,
  expectedSourceSha,
  nowIso = new Date().toISOString(),
}) {
  const validation = validateEvidenceBundle({
    summary,
    manualEvidence,
    rolloutPlan,
    expectedSourceSha,
    nowIso,
  });

  const expectedOrder = rolloutPlan?.executionOrder ?? [];
  const summaryMigrations = Array.isArray(summary?.migrations) ? summary.migrations : [];
  const migrationsByOrder = new Map();
  for (const m of summaryMigrations) {
    if (m && typeof m.order === "number" && !migrationsByOrder.has(m.order)) {
      migrationsByOrder.set(m.order, m);
    }
  }

  const m15 = migrationsByOrder.get(15);
  const seedInfo = evaluateSeedDisposition(summary?.seedStatus, m15);
  const remediationCheck = canRemediateOrder16ViaOrder23(migrationsByOrder, seedInfo.disposition);

  const items = [];
  const blockers = [];
  const manualReviewHolds = [];

  for (const exp of expectedOrder) {
    const m = migrationsByOrder.get(exp.order);
    const version = exp.file.split("/").pop()?.split("_")[0] ?? "";
    if (!m) {
      blockers.push(`Order ${exp.order} (${exp.file}): missing reconciliation entry.`);
      items.push({
        order: exp.order,
        version,
        file: exp.file,
        classification: "UNKNOWN",
        disposition: "BLOCKED",
        reason: "Missing reconciliation entry.",
        failedChecks: [],
        unknownChecks: ["MISSING_EVIDENCE"],
      });
      continue;
    }

    if (exp.order === 15) {
      if (seedInfo.disposition === "BLOCKED") {
        blockers.push(`Order 15 (${exp.file}): ${seedInfo.reason}`);
      } else if (seedInfo.disposition === "HOLD_MANUAL_REVIEW") {
        manualReviewHolds.push(`Order 15 (${exp.file}): ${seedInfo.reason}`);
      }
      items.push({
        order: exp.order,
        version,
        file: exp.file,
        classification: m.classification,
        disposition: seedInfo.disposition,
        reason: seedInfo.reason,
        failedChecks: sortedStrings(m.failedChecks),
        unknownChecks: sortedStrings(m.unknownChecks),
        isSeed: true,
        requiresAuthLink: seedInfo.requiresAuthLink,
      });
      continue;
    }

    if (exp.order === 16 && remediationCheck.eligible) {
      items.push({
        order: exp.order,
        version,
        file: exp.file,
        classification: "APPLIED_DRIFT",
        disposition: "HOLD_MANUAL_REVIEW",
        remediatedByOrder: 23,
        reason: "Preserved as APPLIED_DRIFT; exact anon/authenticated EXECUTE drift on create_consultation_atomic is queued for remediation by order 23.",
        failedChecks: sortedStrings(m.failedChecks),
        unknownChecks: [],
      });
      continue;
    }

    if (exp.order === 23 && remediationCheck.eligible) {
      items.push({
        order: exp.order,
        version,
        file: exp.file,
        classification: m.classification,
        disposition: "REMEDIATION_CANDIDATE",
        remediatesOrder: 16,
        reason: "Narrowly authorized remediation candidate: closes order-16 anon/authenticated EXECUTE grants on create_consultation_atomic.",
        failedChecks: sortedStrings(m.failedChecks),
        unknownChecks: [],
      });
      continue;
    }

    let disposition = "BLOCKED";
    let reason = "";
    switch (m.classification) {
      case "APPLIED_MATCH":
        disposition = "SKIP_VERIFIED";
        reason = "Verified in ledger and PostgreSQL catalogs; no execution needed.";
        break;
      case "NOT_APPLIED":
        disposition = "APPLY_CANDIDATE";
        reason = "Absent from ledger and all expected schema effects are absent.";
        break;
      case "APPLIED_UNTRACKED":
        disposition = "HOLD_MANUAL_REVIEW";
        reason = "Expected schema effects exist without ledger record; never rerun automatically or auto-insert ledger.";
        manualReviewHolds.push(`Order ${exp.order} (${exp.file}): ${reason}`);
        break;
      case "APPLIED_DRIFT":
        disposition = "HOLD_MANUAL_REVIEW";
        reason = `Ledger record exists but invariant drifted (${sortedStrings(m.failedChecks).join(", ") || "drift"}).`;
        blockers.push(`Order ${exp.order} (${exp.file}): ${reason}`);
        break;
      case "PARTIAL_UNTRACKED":
        disposition = "HOLD_MANUAL_REVIEW";
        reason = `Partial or drifted effects exist without ledger record (${sortedStrings(m.failedChecks).join(", ") || "partial"}).`;
        blockers.push(`Order ${exp.order} (${exp.file}): ${reason}`);
        break;
      case "LEDGER_ONLY":
        disposition = "HOLD_MANUAL_REVIEW";
        reason = "Recorded in schema_migrations but expected schema objects are absent.";
        blockers.push(`Order ${exp.order} (${exp.file}): ${reason}`);
        break;
      default:
        disposition = "BLOCKED";
        reason = "Classification UNKNOWN or unresolved checks.";
        blockers.push(`Order ${exp.order} (${exp.file}): ${reason}`);
        break;
    }

    items.push({
      order: exp.order,
      version,
      file: exp.file,
      classification: m.classification,
      disposition,
      reason,
      failedChecks: sortedStrings(m.failedChecks),
      unknownChecks: sortedStrings(m.unknownChecks),
    });
  }

  if (summary?.securitySummary) {
    if ((summary.securitySummary.tablesMissingRlsCount ?? 0) > 0) {
      blockers.push(`SECURITY_SUMMARY: tablesMissingRlsCount=${summary.securitySummary.tablesMissingRlsCount}`);
    }
    if ((summary.securitySummary.securityDefinerMissingSearchPathCount ?? 0) > 0) {
      blockers.push(`SECURITY_SUMMARY: securityDefinerMissingSearchPathCount=${summary.securityDefinerMissingSearchPathCount}`);
    }
    if ((summary.securitySummary.permissivePoliciesCount ?? 0) > 0) {
      blockers.push(`SECURITY_SUMMARY: permissivePoliciesCount=${summary.securitySummary.permissivePoliciesCount}`);
    }
  }

  const classificationCounts = {
    APPLIED_MATCH: 0,
    NOT_APPLIED: 0,
    APPLIED_DRIFT: 0,
    PARTIAL_UNTRACKED: 0,
    APPLIED_UNTRACKED: 0,
    LEDGER_ONLY: 0,
    UNKNOWN: 0,
  };
  const dispositionCounts = {
    SKIP_VERIFIED: 0,
    APPLY_CANDIDATE: 0,
    REMEDIATION_CANDIDATE: 0,
    HOLD_MANUAL_REVIEW: 0,
    BLOCKED: 0,
    SEED_CANDIDATE: 0,
    SEED_VERIFIED: 0,
  };
  for (const item of items) {
    classificationCounts[item.classification] = (classificationCounts[item.classification] ?? 0) + 1;
    dispositionCounts[item.disposition] = (dispositionCounts[item.disposition] ?? 0) + 1;
  }

  let overallStatus = "PLAN_READY_FOR_OWNER_REVIEW";
  if (!validation.valid) {
    overallStatus = "NO_GO";
  } else if (blockers.length > 0 || dispositionCounts.BLOCKED > 0) {
    overallStatus = "BLOCKED";
  } else if (manualReviewHolds.length > 0 || !validation.manualValid) {
    overallStatus = "REVIEW_REQUIRED";
  }

  const orderedVerifiedSkips = items.filter((i) => i.disposition === "SKIP_VERIFIED").map((i) => ({ order: i.order, file: i.file }));
  const orderedSchemaCandidates = items.filter((i) => i.disposition === "APPLY_CANDIDATE").map((i) => ({ order: i.order, file: i.file }));
  const orderedRemediationCandidates = items.filter((i) => i.disposition === "REMEDIATION_CANDIDATE").map((i) => ({ order: i.order, file: i.file, remediatesOrder: i.remediatesOrder }));

  const privateReport = {
    schemaVersion: DISPOSITION_SCHEMA_VERSION,
    hostedExecutionAuthorized: false,
    executionCapability: "NONE_READ_ONLY_PLANNER",
    sourceSha: expectedSourceSha ?? null,
    targetProjectRef: TARGET_PREVIEW_REF,
    evidenceInspectedAt: summary?.inspectedAt ?? null,
    overallStatus,
    validationErrors: validation.errors,
    manualDashboardPending: validation.manualPending,
    totalMigrationsInspected: items.length,
    classificationCounts,
    dispositionCounts,
    orderedVerifiedSkips,
    orderedSchemaCandidates,
    orderedRemediationCandidates,
    seedDisposition: {
      order: 15,
      file: "supabase/migrations/202612140002_rich_portfolio_seed.sql",
      seedStatus: summary?.seedStatus ?? "UNKNOWN",
      disposition: seedInfo.disposition,
      reason: seedInfo.reason,
      requiresAuthLink: seedInfo.requiresAuthLink,
    },
    blockers: sortedStrings(blockers),
    manualReviewHolds: sortedStrings(manualReviewHolds),
    remediationEligibility: remediationCheck,
    requiredPreExecutionSteps: [
      "Take Supabase dashboard backup / pg_dump --schema-only of vjlbulywfkixfdsibqgc.",
      "Execute scripts/optional-preservation-snapshot.sql and scripts/optional-rollout-preflight.sql privately.",
      "Obtain explicit owner authorization before applying any candidate.",
    ],
    requiredPostflightChecks: [
      "Execute scripts/optional-rollout-postflight.sql (including create_consultation_atomic privilege matrix).",
      "Re-run read-only reconciliation (npm run reconcile:preview -- --write-report) and confirm APPLIED_MATCH.",
    ],
    migrations: items,
  };

  const sanitizedSummary = {
    schemaVersion: DISPOSITION_SCHEMA_VERSION,
    hostedExecutionAuthorized: false,
    sourceSha: expectedSourceSha ?? null,
    targetProjectRef: TARGET_PREVIEW_REF,
    evidenceInspectedAt: summary?.inspectedAt ?? null,
    overallStatus,
    totalMigrationsInspected: items.length,
    classificationCounts,
    dispositionCounts,
    orderedVerifiedSkips,
    orderedSchemaCandidates,
    orderedRemediationCandidates,
    seedDisposition: privateReport.seedDisposition,
    blockers: privateReport.blockers,
    manualReviewHolds: privateReport.manualReviewHolds,
    requiredDashboardChecks: REQUIRED_MANUAL_CHECKS,
    manualDashboardPending: validation.manualPending,
    backupAndPreservationStatus: "REQUIRED_BEFORE_OWNER_AUTHORIZED_EXECUTION",
    requiredPostflightChecks: privateReport.requiredPostflightChecks,
    explicitOwnerApprovalRequired: true,
    validationErrors: validation.errors,
  };

  return { privateReport, sanitizedSummary };
}
