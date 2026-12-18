import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { FORWARD_MIGRATION_PROBES, SEED_EXPECTED_IDENTIFIERS } from "./migration-probes-manifest.mjs";

export const TARGET_PREVIEW_REF = "vjlbulywfkixfdsibqgc";
export const TARGET_PREVIEW_ORIGIN = "https://cliniqplus.vercel.app";
const UNSAFE_SSL_MODES = new Set(["disable", "allow", "prefer", "no-verify"]);

export function sanitizeReconciliationError(err) {
  const msg = err instanceof Error ? err.message : String(err ?? "unknown error");
  return msg
    .replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, "postgresql://[REDACTED]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/sb_(?:secret|publishable)_[A-Za-z0-9_-]+/gi, "[REDACTED_KEY]")
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[REDACTED_JWT]")
    .slice(0, 260);
}

/**
 * Normalizes PostgreSQL identity argument lists into ordered type arrays so
 * schema search_path variations (`public.users` vs `users`, `extensions.vector` vs `vector`,
 * `timestamp with time zone` vs `timestamptz`) compare deterministically.
 * @param {string} rawArgs
 * @returns {string[]}
 */
export function normalizeIdentityArgTypes(rawArgs) {
  const trimmed = String(rawArgs ?? "").trim();
  if (!trimmed) return [];
  const parts = [];
  let depth = 0;
  let cur = "";
  for (const ch of trimmed) {
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      parts.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());

  return parts.map((p) => {
    let clean = p.replace(/\s+/g, " ").replace(/["']/g, "").trim();
    // Drop optional leading IN/OUT/INOUT mode
    clean = clean.replace(/^(?:IN|OUT|INOUT|VARIADIC)\s+/i, "");
    // Strip DEFAULT ... if someone passed default in spec
    clean = clean.replace(/\s+DEFAULT\s+[\s\S]*$/i, "").trim();
    // If "param_name type", extract type part while keeping multi-word built-in types intact
    const knownMultiWord = clean.match(
      /^(?:[a-z_][a-z0-9_$]*\s+)?(timestamp with time zone|timestamp without time zone|time with time zone|time without time zone|double precision|character varying(?:\([^)]+\))?|character(?:\([^)]+\))?|bit varying(?:\([^)]+\))?)$/i
    );
    let typePart;
    if (knownMultiWord) {
      typePart = knownMultiWord[1];
    } else if (/^(?:timestamp|time|double|character|bit)\b/i.test(clean)) {
      typePart = clean;
    } else {
      const tokens = clean.split(" ");
      typePart = tokens.length > 1 ? tokens.slice(1).join(" ") : tokens[0];
    }
    return typePart
      .toLowerCase()
      .replace(/\b(?:public|extensions)\./g, "")
      .replace(/\btimestamp with time zone\b/g, "timestamptz")
      .replace(/\binteger\b/g, "int4")
      .replace(/\bbigint\b/g, "int8")
      .replace(/\bboolean\b/g, "bool")
      .trim();
  });
}

export function signatureKey(schema, name, argTypes) {
  return `${schema.toLowerCase()}.${name.toLowerCase()}(${argTypes.join(",")})`;
}

/**
 * Strictly validates CLINIQ_PREVIEW_DATABASE_URL so read-only inspection can ONLY target
 * vjlbulywfkixfdsibqgc over TLS-verified PostgreSQL in session mode (port 5432) and
 * refuses insecure sslmode, foreign hosts, or transaction-mode pooler port 6543.
 */
export function validatePreviewDatabaseUrl(rawUrl, projectRef = TARGET_PREVIEW_REF) {
  if (!rawUrl || typeof rawUrl !== "string" || !rawUrl.trim()) {
    return {
      ok: false,
      code: "BLOCKED_CREDENTIALS",
      message: "CLINIQ_PREVIEW_DATABASE_URL is not configured; cannot establish read-only PostgreSQL session.",
    };
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return {
      ok: false,
      code: "INVALID_DATABASE_URL",
      message: "CLINIQ_PREVIEW_DATABASE_URL is not a valid URL.",
    };
  }

  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    return {
      ok: false,
      code: "INVALID_PROTOCOL",
      message: "CLINIQ_PREVIEW_DATABASE_URL must use postgresql:// or postgres://.",
    };
  }

  if (!parsed.password) {
    return {
      ok: false,
      code: "MISSING_PASSWORD",
      message: "CLINIQ_PREVIEW_DATABASE_URL must include credentials.",
    };
  }

  const sslMode = (parsed.searchParams.get("sslmode") ?? "").trim().toLowerCase();
  if (sslMode && UNSAFE_SSL_MODES.has(sslMode)) {
    return {
      ok: false,
      code: "INSECURE_SSL_MODE",
      message: `Refusing insecure sslmode=${sslMode}; verified TLS (rejectUnauthorized: true) is required.`,
    };
  }

  const host = parsed.hostname.toLowerCase();
  const user = decodeURIComponent(parsed.username || "");
  const isDirectTarget = host === `db.${projectRef}.supabase.co` && user === "postgres";
  const isPoolerTarget =
    /^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(host) &&
    (user === `postgres.${projectRef}` || user.endsWith(`.${projectRef}`));

  if (!isDirectTarget && !isPoolerTarget) {
    return {
      ok: false,
      code: "TARGET_PROJECT_MISMATCH",
      message: "Refusing connection — target URL does not match verified preview project vjlbulywfkixfdsibqgc.",
    };
  }

  const port = parsed.port ? Number(parsed.port) : 5432;
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    return {
      ok: false,
      code: "INVALID_PORT",
      message: "Invalid PostgreSQL port in CLINIQ_PREVIEW_DATABASE_URL.",
    };
  }

  if (port !== 5432) {
    return {
      ok: false,
      code: "INVALID_CONNECTION_MODE",
      message: `Refusing port ${port}; session-mode TLS PostgreSQL on port 5432 is required (transaction pooler port 6543 is unsupported for REPEATABLE READ READ ONLY catalog snapshots).`,
    };
  }

  const connectionMode = isPoolerTarget ? "supabase-session-pooler" : "supabase-direct-session";

  return {
    ok: true,
    connectionMode,
    port,
    pgConfig: {
      host,
      port,
      user,
      password: decodeURIComponent(parsed.password),
      database: parsed.pathname && parsed.pathname !== "/" ? parsed.pathname.slice(1) : "postgres",
      ssl: {
        rejectUnauthorized: true,
        servername: host,
      },
      connectionTimeoutMillis: 10_000,
      statement_timeout: 15_000,
      query_timeout: 20_000,
      idle_in_transaction_session_timeout: 10_000,
    },
  };
}

/**
 * Evaluates aggregate seed evidence for 202612140002_rich_portfolio_seed.sql.
 * Returns ONLY counts & immutable synthetic ID matches — zero names, emails, or clinical payload text.
 */
export function classifySeedState(seedEvidence) {
  if (!seedEvidence || seedEvidence.status === "UNAVAILABLE" || seedEvidence.permissionDenied) {
    return {
      state: "INSUFFICIENT_EVIDENCE",
      reason: seedEvidence?.reason ?? "Seed tables or permissions unavailable to inspect aggregate demo state.",
      details: seedEvidence ?? null,
    };
  }

  const {
    workspaceExists,
    workspaceIsDemo,
    usersMatched = 0,
    usersExpected = SEED_EXPECTED_IDENTIFIERS.userIds.length,
    patientsMatched = 0,
    patientsExpected = SEED_EXPECTED_IDENTIFIERS.patientIds.length,
    consultationsMatched = 0,
    consultationsExpected = SEED_EXPECTED_IDENTIFIERS.consultationIds.length,
    emrVersionsMatched = 0,
    emrVersionsExpected = SEED_EXPECTED_IDENTIFIERS.emrVersionIds.length,
    prescriptionsMatched = 0,
    prescriptionsExpected = SEED_EXPECTED_IDENTIFIERS.prescriptionIds.length,
    documentsMatched = 0,
    documentsExpected = SEED_EXPECTED_IDENTIFIERS.documentIds.length,
    familyMembersMatched = 0,
    familyMembersExpected = SEED_EXPECTED_IDENTIFIERS.familyMemberIds.length,
    tariffPresent = false,
    nonDemoConflictCount = 0,
  } = seedEvidence;

  const totalPresent =
    (workspaceExists ? 1 : 0) +
    usersMatched +
    patientsMatched +
    consultationsMatched +
    emrVersionsMatched +
    prescriptionsMatched +
    documentsMatched +
    familyMembersMatched +
    (tariffPresent ? 1 : 0);

  const totalExpected =
    1 +
    usersExpected +
    patientsExpected +
    consultationsExpected +
    emrVersionsExpected +
    prescriptionsExpected +
    documentsExpected +
    familyMembersExpected +
    1;

  if (totalPresent === 0) {
    return {
      state: "SEED_ABSENT",
      matchedCount: 0,
      expectedCount: totalExpected,
      reason: "0 canonical synthetic portfolio seed records present.",
    };
  }

  if (nonDemoConflictCount > 0 || (workspaceExists && workspaceIsDemo !== true)) {
    return {
      state: "SEED_UNEXPECTED",
      matchedCount: totalPresent,
      expectedCount: totalExpected,
      reason: `Canonical seed IDs present with unexpected non-demo state (nonDemoConflictCount=${nonDemoConflictCount}, workspaceIsDemo=${workspaceIsDemo}).`,
    };
  }

  if (totalPresent === totalExpected) {
    return {
      state: "SEED_COMPLETE",
      matchedCount: totalPresent,
      expectedCount: totalExpected,
      reason: `All ${totalExpected}/${totalExpected} canonical synthetic seed identifiers/groups present with is_demo=true.`,
    };
  }

  return {
    state: "SEED_PARTIAL",
    matchedCount: totalPresent,
    expectedCount: totalExpected,
    reason: `Partial synthetic seed state (${totalPresent}/${totalExpected} canonical synthetic items present).`,
  };
}

function verifyPredecessorState(pv, { tablesMap, colsMap, consByKey, idxsByKey, triggersByKey, funcsBySig }) {
  for (const tbl of pv.absentTables ?? []) {
    if (tablesMap.has(tbl.toLowerCase())) return false;
  }
  for (const col of pv.absentColumns ?? []) {
    if (colsMap.has(col.toLowerCase())) return false;
  }
  for (const idx of pv.absentIndexes ?? []) {
    if (idxsByKey.has(idx.toLowerCase())) return false;
  }
  for (const trg of pv.absentTriggers ?? []) {
    if (triggersByKey.has(trg.toLowerCase())) return false;
  }
  for (const con of pv.absentConstraints ?? []) {
    if (consByKey.has(con.toLowerCase())) return false;
  }
  for (const fnSig of pv.absentFunctions ?? []) {
    const m = fnSig.match(/^([^.]+)\.([^(]+)\((.*)\)$/);
    if (!m) return false;
    const key = signatureKey(m[1], m[2], normalizeIdentityArgTypes(m[3]));
    if (funcsBySig.has(key)) return false;
  }
  for (const pc of pv.predecessorConstraints ?? []) {
    const row = consByKey.get(`${pc.schema}.${pc.table}:${pc.name}`.toLowerCase());
    if (!row) return false;
    const defLower = String(row.definition ?? "").toLowerCase();
    for (const inc of pc.defIncludes ?? []) {
      if (!defLower.includes(inc.toLowerCase())) return false;
    }
    for (const exc of pc.defExcludes ?? []) {
      if (defLower.includes(exc.toLowerCase())) return false;
    }
  }
  for (const pf of pv.predecessorFunctions ?? []) {
    const key = signatureKey(pf.schema, pf.name, normalizeIdentityArgTypes(pf.identityArgs));
    const row = funcsBySig.get(key);
    if (!row) return false;
    for (const [flag, expected] of Object.entries(pf.expectedFlags ?? {})) {
      if (row.semanticFlags?.[flag] !== expected) return false;
    }
  }
  return true;
}

/**
 * Classifies one migration strictly from ledger + material schema/security/seed evidence:
 * APPLIED_MATCH | NOT_APPLIED | APPLIED_DRIFT | PARTIAL_UNTRACKED | APPLIED_UNTRACKED | LEDGER_ONLY | UNKNOWN
 */
export function evaluateMigrationEvidence(probe, ledgerStatus, ledgerVersions, detected) {
  const version = probe.version;
  const inLedger = Boolean(ledgerStatus === "PRESENT" && ledgerVersions && ledgerVersions.has(version));

  if (!detected || detected.permissionErrors?.length > 0) {
    return {
      order: probe.order,
      file: probe.file,
      version,
      classification: "UNKNOWN",
      inLedger: ledgerStatus === "PRESENT" ? inLedger : null,
      checksPassed: 0,
      checksFailed: 0,
      checksUnknown: 1,
      failedChecks: [],
      unknownChecks: [
        detected?.permissionErrors?.[0] ?? "Catalog inspection evidence unavailable.",
      ],
      reason: detected?.permissionErrors?.[0] ?? "Hosted database inspection was not executed.",
    };
  }

  // Handle seed migration 202612140002 specifically
  if (probe.seedCheck) {
    const seed = classifySeedState(detected.seedEvidence);
    let classification = "UNKNOWN";
    let checksPassed = 0;
    let checksFailed = 0;
    let checksUnknown = 0;
    const failedChecks = [];
    const unknownChecks = [];

    if (seed.state === "INSUFFICIENT_EVIDENCE") {
      classification = "UNKNOWN";
      checksUnknown = 1;
      unknownChecks.push(seed.reason);
    } else if (seed.state === "SEED_COMPLETE") {
      checksPassed = 1;
      classification = inLedger
        ? "APPLIED_MATCH"
        : ledgerStatus === "ABSENT" || ledgerStatus === "PRESENT"
          ? "APPLIED_UNTRACKED"
          : "UNKNOWN";
    } else if (seed.state === "SEED_ABSENT") {
      classification = inLedger ? "LEDGER_ONLY" : "NOT_APPLIED";
      if (inLedger) {
        checksFailed = 1;
        failedChecks.push("seed:SEED_ABSENT_DESPITE_LEDGER");
      }
    } else {
      checksFailed = 1;
      failedChecks.push(`seed:${seed.state}`);
      classification = inLedger ? "APPLIED_DRIFT" : "PARTIAL_UNTRACKED";
    }

    return {
      order: probe.order,
      file: probe.file,
      version,
      classification,
      inLedger: ledgerStatus === "PRESENT" ? inLedger : null,
      seedState: seed.state,
      checksPassed,
      checksFailed,
      checksUnknown,
      failedChecks,
      unknownChecks,
      reason: seed.reason,
    };
  }

  const tablesMap = new Map((detected.tables ?? []).map((t) => [`${t.schema}.${t.table}`.toLowerCase(), t]));
  const colsMap = new Map(
    (detected.columns ?? []).map((c) => [`${c.schema}.${c.table}.${c.column}`.toLowerCase(), c])
  );
  const consByKey = new Map(
    (detected.constraints ?? []).map((c) => [`${c.schema}.${c.table}:${c.name}`.toLowerCase(), c])
  );
  const idxsByKey = new Map(
    (detected.indexes ?? []).map((i) => [`${i.schema}.${i.name}`.toLowerCase(), i])
  );
  const triggersByKey = new Map(
    (detected.triggers ?? []).map((t) => [`${t.schema}.${t.table}:${t.name}`.toLowerCase(), t])
  );
  const policiesByKey = new Map(
    (detected.policies ?? []).map((p) => [`${p.schema}.${p.table}:${p.name}`.toLowerCase(), p])
  );
  const funcsBySig = new Map();
  for (const fn of detected.functions ?? []) {
    const key = signatureKey(fn.schema, fn.name, normalizeIdentityArgTypes(fn.identityArgs));
    funcsBySig.set(key, fn);
  }
  const extsSet = new Set((detected.extensions ?? []).map((e) => e.name.toLowerCase()));
  const tableGrantsMap = detected.tableGrants ?? {};

  const passed = [];
  const failed = [];
  const unknown = [];
  let absentCount = 0;
  let presentCount = 0;

  // 1. Extensions
  for (const ext of probe.extensions ?? []) {
    if (extsSet.has(ext.toLowerCase())) {
      presentCount += 1;
      passed.push(`ext:${ext}`);
    } else {
      absentCount += 1;
      failed.push(`ext:${ext}:missing`);
    }
  }

  // 2. Tables (RLS, FORCE RLS, and exact/forbidden role privileges)
  for (const tp of probe.tables ?? []) {
    const fq = `${tp.schema}.${tp.table}`.toLowerCase();
    const row = tablesMap.get(fq);
    if (!row) {
      absentCount += 1;
      failed.push(`table:${fq}:missing`);
      continue;
    }
    presentCount += 1;
    let tableOk = true;
    if (tp.requireRls && !row.rlsEnabled) {
      tableOk = false;
      failed.push(`table:${fq}:rls_disabled`);
    }
    if (tp.requireForceRls && !row.forceRls) {
      tableOk = false;
      failed.push(`table:${fq}:force_rls_disabled`);
    }
    const grantsForTable = tableGrantsMap[fq] ?? {};
    for (const forb of tp.forbiddenRoles ?? []) {
      const privs = grantsForTable[forb] ?? grantsForTable[forb.toUpperCase()] ?? [];
      if (privs.length > 0) {
        tableOk = false;
        failed.push(`table:${fq}:forbidden_grant(${forb}:${privs.join(",")})`);
      }
    }
    if (tp.exactPrivilegesByRole) {
      for (const [roleName, expectedPrivs] of Object.entries(tp.exactPrivilegesByRole)) {
        const actualSorted = [...new Set((grantsForTable[roleName] ?? []).map((x) => x.toUpperCase()))].sort();
        const expectedSorted = [...new Set(expectedPrivs.map((x) => x.toUpperCase()))].sort();
        if (actualSorted.join(",") !== expectedSorted.join(",")) {
          tableOk = false;
          failed.push(
            `table:${fq}:grant_drift(${roleName}:expected=${expectedSorted.join("+")}:actual=${actualSorted.join("+") || "none"})`
          );
        }
      }
    }
    if (tableOk) passed.push(`table:${fq}`);
  }

  // 3. Columns
  for (const cp of probe.columns ?? []) {
    const fq = `${cp.schema}.${cp.table}.${cp.column}`.toLowerCase();
    const col = colsMap.get(fq);
    if (!col) {
      absentCount += 1;
      failed.push(`col:${fq}:missing`);
      continue;
    }
    presentCount += 1;
    let ok = true;
    if (cp.dataType && col.dataType.toLowerCase() !== cp.dataType.toLowerCase()) {
      ok = false;
      failed.push(`col:${fq}:type(${col.dataType}!=${cp.dataType})`);
    }
    if (cp.notNull === true && col.isNullable !== "NO") {
      ok = false;
      failed.push(`col:${fq}:nullable`);
    }
    if (ok) passed.push(`col:${fq}`);
  }

  // 4. Constraints (exact validity + definition + FK ON DELETE behavior + superseded allowance)
  for (const kp of probe.constraints ?? []) {
    const key = `${kp.schema}.${kp.table}:${kp.name}`.toLowerCase();
    let row = consByKey.get(key);
    let satisfiedViaSupersede = false;
    if (!row && kp.supersededByConstraints?.length) {
      for (const alt of kp.supersededByConstraints) {
        const altRow = consByKey.get(`${kp.schema}.${kp.table}:${alt}`.toLowerCase());
        if (altRow && altRow.validated !== false) {
          row = altRow;
          satisfiedViaSupersede = true;
          break;
        }
      }
    }
    if (!row) {
      absentCount += 1;
      failed.push(`constraint:${key}:missing`);
      continue;
    }
    presentCount += 1;
    if (satisfiedViaSupersede) {
      passed.push(`constraint:${key}(superseded_ok)`);
      continue;
    }
    let ok = true;
    if (kp.mustBeValid !== false && row.validated === false) {
      ok = false;
      failed.push(`constraint:${key}:unvalidated`);
    }
    if (kp.type && row.contype !== kp.type) {
      ok = false;
      failed.push(`constraint:${key}:type(${row.contype}!=${kp.type})`);
    }
    if (kp.onDelete && row.confdeltype !== kp.onDelete) {
      ok = false;
      failed.push(`constraint:${key}:on_delete(${row.confdeltype}!=${kp.onDelete})`);
    }
    const defLower = String(row.definition ?? "").toLowerCase();
    for (const needle of kp.defIncludes ?? []) {
      if (!defLower.includes(needle.toLowerCase())) {
        ok = false;
        failed.push(`constraint:${key}:def_missing(${needle})`);
      }
    }
    for (const bad of kp.defExcludes ?? []) {
      if (defLower.includes(bad.toLowerCase())) {
        ok = false;
        failed.push(`constraint:${key}:def_forbidden(${bad})`);
      }
    }
    if (ok) passed.push(`constraint:${key}`);
  }

  // 5. Indexes + Absent superseded indexes
  for (const ip of probe.indexes ?? []) {
    const key = `${ip.schema}.${ip.name}`.toLowerCase();
    let row = idxsByKey.get(key);
    if (!row && ip.supersededByIndex) {
      row = idxsByKey.get(ip.supersededByIndex.toLowerCase());
    }
    if (!row) {
      absentCount += 1;
      failed.push(`index:${key}:missing`);
      continue;
    }
    presentCount += 1;
    let ok = true;
    if (row.table && `${row.schema}.${row.table}`.toLowerCase() !== `${ip.schema}.${ip.table}`.toLowerCase()) {
      ok = false;
      failed.push(`index:${key}:wrong_table(${row.table})`);
    }
    if (ip.mustBeValid !== false && row.isValid === false) {
      ok = false;
      failed.push(`index:${key}:invalid`);
    }
    if (ip.unique === true && row.isUnique === false) {
      ok = false;
      failed.push(`index:${key}:not_unique`);
    }
    const defLower = String(row.indexdef ?? "").toLowerCase();
    for (const needle of ip.defIncludes ?? []) {
      if (!defLower.includes(needle.toLowerCase())) {
        ok = false;
        failed.push(`index:${key}:def_missing(${needle})`);
      }
    }
    if (ok) passed.push(`index:${key}`);
  }

  for (const absIdx of probe.absentIndexes ?? []) {
    const key = `${absIdx.schema}.${absIdx.name}`.toLowerCase();
    if (idxsByKey.has(key)) {
      failed.push(`absent_index:${key}:still_present`);
    } else {
      passed.push(`absent_index:${key}`);
    }
  }

  // 6. Triggers (must bind exact table + function + timing + events)
  for (const tr of probe.triggers ?? []) {
    const key = `${tr.schema}.${tr.table}:${tr.name}`.toLowerCase();
    const row = triggersByKey.get(key);
    if (!row) {
      absentCount += 1;
      failed.push(`trigger:${key}:missing`);
      continue;
    }
    presentCount += 1;
    let ok = true;
    const expectedFn = `${tr.functionSchema}.${tr.functionName}`.toLowerCase();
    const actualFn = `${row.functionSchema}.${row.functionName}`.toLowerCase();
    if (actualFn !== expectedFn) {
      ok = false;
      failed.push(`trigger:${key}:fn(${actualFn}!=${expectedFn})`);
    }
    if (tr.timing && String(row.timing ?? "").toUpperCase() !== tr.timing) {
      ok = false;
      failed.push(`trigger:${key}:timing(${row.timing}!=${tr.timing})`);
    }
    for (const ev of tr.events ?? []) {
      if (!String(row.events ?? []).toUpperCase().includes(ev)) {
        ok = false;
        failed.push(`trigger:${key}:event_missing(${ev})`);
      }
    }
    if (ok) passed.push(`trigger:${key}`);
  }

  // 7. Policies (exact table, cmd, roles, normalized expressions, RLS active)
  for (const pol of probe.policies ?? []) {
    const key = `${pol.schema}.${pol.table}:${pol.name}`.toLowerCase();
    const tbl = tablesMap.get(`${pol.schema}.${pol.table}`.toLowerCase());
    const row = policiesByKey.get(key);
    if (!row) {
      absentCount += 1;
      failed.push(`policy:${key}:missing`);
      continue;
    }
    presentCount += 1;
    let ok = true;
    if (pol.requireRls && (!tbl || !tbl.rlsEnabled)) {
      ok = false;
      failed.push(`policy:${key}:table_rls_disabled`);
    }
    if (pol.cmd && String(row.cmd ?? "").toUpperCase() !== pol.cmd) {
      ok = false;
      failed.push(`policy:${key}:cmd(${row.cmd}!=${pol.cmd})`);
    }
    if (pol.roles?.length) {
      const actualRoles = (row.roles ?? []).map((r) => r.toLowerCase()).sort();
      const expRoles = pol.roles.map((r) => r.toLowerCase()).sort();
      if (actualRoles.join(",") !== expRoles.join(",")) {
        ok = false;
        failed.push(`policy:${key}:roles(${actualRoles.join(",")}!=${expRoles.join(",")})`);
      }
    }
    const qualLower = String(row.qual ?? "").toLowerCase();
    for (const needle of pol.qualIncludes ?? []) {
      if (!qualLower.includes(needle.toLowerCase())) {
        ok = false;
        failed.push(`policy:${key}:qual_missing(${needle})`);
      }
    }
    for (const bad of pol.qualExcludes ?? []) {
      if (qualLower.includes(bad.toLowerCase())) {
        ok = false;
        failed.push(`policy:${key}:qual_forbidden(${bad})`);
      }
    }
    if (ok) passed.push(`policy:${key}`);
  }

  // 8. Functions (exact overload matching, prosecdef, search_path, grants, semantic flags)
  for (const fp of probe.functions ?? []) {
    const candidateTuples = fp.acceptedIdentityArgs?.length
      ? fp.acceptedIdentityArgs.map((arr) => normalizeIdentityArgTypes(arr.join(", ")))
      : [normalizeIdentityArgTypes(fp.identityArgs)];

    let row = null;
    let matchedSig = signatureKey(fp.schema, fp.name, candidateTuples[0]);
    for (const tuple of candidateTuples) {
      const sig = signatureKey(fp.schema, fp.name, tuple);
      if (funcsBySig.has(sig)) {
        row = funcsBySig.get(sig);
        matchedSig = sig;
        break;
      }
    }

    if (!row) {
      absentCount += 1;
      failed.push(`fn:${matchedSig}:missing`);
      continue;
    }
    presentCount += 1;
    let ok = true;
    if (typeof fp.securityDefiner === "boolean" && Boolean(row.securityDefiner) !== fp.securityDefiner) {
      ok = false;
      failed.push(`fn:${matchedSig}:prosecdef(${row.securityDefiner}!=${fp.securityDefiner})`);
    }
    if (fp.requireSearchPath) {
      const hasSearchPath = (row.proconfig ?? []).some((c) => /^search_path=/i.test(c));
      if (!hasSearchPath) {
        ok = false;
        failed.push(`fn:${matchedSig}:missing_search_path`);
      }
    }
    const needsPrivilegeCheck = Boolean(
      (fp.allowedExecuteRoles?.length ?? 0) > 0 || (fp.forbiddenExecuteRoles?.length ?? 0) > 0
    );
    if (needsPrivilegeCheck && !Array.isArray(row.executeRoles)) {
      ok = false;
      unknown.push(`fn:${matchedSig}:privilege_evidence_missing`);
    } else {
      const execRoles = new Set((row.executeRoles ?? []).map((r) => r.toLowerCase()));
      for (const reqRole of fp.allowedExecuteRoles ?? []) {
        if (!execRoles.has(reqRole.toLowerCase())) {
          ok = false;
          failed.push(`fn:${matchedSig}:missing_grant(${reqRole})`);
        }
      }
      for (const forbRole of fp.forbiddenExecuteRoles ?? []) {
        if (execRoles.has(forbRole.toLowerCase())) {
          ok = false;
          failed.push(`fn:${matchedSig}:forbidden_grant(${forbRole})`);
        }
      }
    }
    for (const flag of fp.semanticFlags ?? []) {
      const flagVal = row.semanticFlags?.[flag];
      if (flagVal === undefined) {
        ok = false;
        unknown.push(`fn:${matchedSig}:semantic_unknown(${flag})`);
      } else if (flagVal !== true) {
        ok = false;
        failed.push(`fn:${matchedSig}:semantic_drift(${flag})`);
      }
    }
    if (ok) passed.push(`fn:${matchedSig}`);
  }

  for (const absFn of probe.absentFunctions ?? []) {
    const sig = signatureKey(absFn.schema, absFn.name, normalizeIdentityArgTypes(absFn.identityArgs));
    if (funcsBySig.has(sig)) {
      failed.push(`absent_fn:${sig}:still_present`);
    } else {
      passed.push(`absent_fn:${sig}`);
    }
  }

  // Final classification across all 7 required outcomes
  const totalEvaluated = passed.length + failed.length + unknown.length;
  let classification = "UNKNOWN";

  let predecessorStateVerified = false;
  if (totalEvaluated === 0) {
    classification = "UNKNOWN";
  } else if (unknown.length > 0 && failed.length === 0) {
    classification = "UNKNOWN";
  } else if (failed.length === 0 && unknown.length === 0) {
    if (ledgerStatus === "PRESENT") {
      classification = inLedger ? "APPLIED_MATCH" : "APPLIED_UNTRACKED";
    } else if (ledgerStatus === "ABSENT") {
      classification = "APPLIED_UNTRACKED";
    } else {
      classification = "UNKNOWN";
    }
  } else if (presentCount === 0 && failed.length > 0) {
    // No positive signature objects exist at all
    if (ledgerStatus === "PRESENT" && inLedger) {
      classification = "LEDGER_ONLY";
    } else if (ledgerStatus === "ABSENT" || (ledgerStatus === "PRESENT" && !inLedger)) {
      classification = unknown.length > 0 ? "UNKNOWN" : "NOT_APPLIED";
    } else {
      classification = "UNKNOWN";
    }
  } else {
    // Some objects exist, some failed or drifted
    if (ledgerStatus === "PRESENT" && inLedger) {
      classification = "APPLIED_DRIFT";
    } else if (
      (ledgerStatus === "ABSENT" || (ledgerStatus === "PRESENT" && !inLedger)) &&
      probe.predecessorVerification &&
      unknown.length === 0 &&
      verifyPredecessorState(probe.predecessorVerification, {
        tablesMap,
        colsMap,
        consByKey,
        idxsByKey,
        triggersByKey,
        funcsBySig,
      })
    ) {
      classification = "NOT_APPLIED";
      predecessorStateVerified = true;
    } else {
      classification = "PARTIAL_UNTRACKED";
    }
  }

  const reason =
    failed.length === 0 && unknown.length === 0
      ? `All ${passed.length} material checks passed (${inLedger ? "recorded in schema_migrations" : "absent from schema_migrations"}).`
      : predecessorStateVerified && probe.predecessorVerification
        ? `Predecessor state verified (${probe.predecessorVerification.predecessorSummary}); zero target-specific effects present.`
        : `${passed.length} passed, ${failed.length} failed, ${unknown.length} unknown: ${[...failed, ...unknown].slice(0, 4).join("; ")}`;

  return {
    order: probe.order,
    file: probe.file,
    version,
    summary: probe.summary,
    classification,
    predecessorStateVerified,
    inLedger: ledgerStatus === "PRESENT" ? inLedger : null,
    checksPassed: passed.length,
    checksFailed: failed.length,
    checksUnknown: unknown.length,
    passedChecks: passed,
    failedChecks: failed,
    unknownChecks: unknown,
    manualOrDashboardChecks: probe.manualOrDashboardChecks ?? [],
    reason,
  };
}

/**
 * @param {unknown} _rolloutPlan
 * @param {Set<string> | null} ledgerVersions
 * @param {Record<string, any> | null} detected
 * @param {'PRESENT' | 'ABSENT' | 'UNREADABLE' | 'UNKNOWN' | null} [ledgerStatus]
 */
export function classifyForwardMigrations(_rolloutPlan, ledgerVersions, detected, ledgerStatus = null) {
  const effectiveLedgerStatus =
    ledgerStatus ?? (ledgerVersions instanceof Set ? "PRESENT" : detected ? "ABSENT" : "UNKNOWN");

  return FORWARD_MIGRATION_PROBES.map((probe) =>
    evaluateMigrationEvidence(probe, effectiveLedgerStatus, ledgerVersions, detected)
  );
}

export async function probePreviewBuildHttp(origin = TARGET_PREVIEW_ORIGIN, deps = {}) {
  const fetcher = deps.fetcher ?? fetch;
  const timeoutMs = deps.timeoutMs ?? 8_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const cleanOrigin = origin.replace(/\/$/, "");
    const res = await fetcher(`${cleanOrigin}/api/build`, {
      method: "GET",
      redirect: "manual",
      headers: { "Cache-Control": "no-cache" },
      signal: controller.signal,
    });
    const contentType = res.headers.get("content-type") ?? "";
    const location = res.headers.get("location") ?? null;

    if (res.status >= 300 && res.status < 400 && location && location.includes("vercel.com/sso")) {
      return {
        status: "BLOCKED_VERCEL_SSO",
        httpStatus: res.status,
        redirectedToSso: true,
        buildIdentity: null,
        message: "Vercel Deployment Protection / SSO requires authenticated access before /api/build can be read.",
      };
    }

    if (res.ok && contentType.includes("application/json")) {
      const json = await res.json();
      const sourceSha =
        typeof json?.sourceSha === "string" && /^[a-f0-9]{40}$/.test(json.sourceSha)
          ? json.sourceSha
          : null;
      const parserSha256 =
        typeof json?.parserSha256 === "string" && /^[a-f0-9]{64}$/.test(json.parserSha256)
          ? json.parserSha256
          : null;
      if (!sourceSha || !parserSha256) {
        return {
          status: "UNVERIFIED",
          httpStatus: res.status,
          redirectedToSso: false,
          buildIdentity: { sourceSha, parserSha256 },
          message: "Unexpected /api/build JSON shape (missing valid 40-char sourceSha or 64-char parserSha256).",
        };
      }
      return {
        status: "VERIFIED",
        httpStatus: res.status,
        redirectedToSso: false,
        buildIdentity: {
          sourceSha,
          parserSha256,
        },
      };
    }

    return {
      status: "UNVERIFIED",
      httpStatus: res.status,
      redirectedToSso: false,
      buildIdentity: null,
      message: `Unexpected /api/build response (HTTP ${res.status}, content-type=${contentType || "none"}).`,
    };
  } catch (err) {
    return {
      status: "UNREACHABLE",
      httpStatus: null,
      redirectedToSso: false,
      buildIdentity: null,
      message: sanitizeReconciliationError(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function queryObjectPresence(client) {
  const permissionErrors = [];
  const safeQuery = async (label, sqlText, params = []) => {
    try {
      return await client.query(sqlText, params);
    } catch (err) {
      const code = typeof err?.code === "string" ? err.code : "";
      if (code === "42501" || /permission denied|insufficient_privilege/i.test(String(err?.message ?? ""))) {
        permissionErrors.push(`INSUFFICIENT_PERMISSION(${label})`);
        return null;
      }
      throw err;
    }
  };

  const identityRes = await client.query(
    `SELECT current_database() AS database_name,
            current_setting('server_version') AS server_version,
            to_regclass('supabase_migrations.schema_migrations') IS NOT NULL AS has_migration_ledger,
            to_regclass('private.preview_provisioning') IS NOT NULL AS has_preview_provisioning`
  );
  const meta = identityRes.rows[0] ?? {};

  let ledgerStatus = meta.has_migration_ledger ? "PRESENT" : "ABSENT";
  let ledgerVersions = null;
  if (meta.has_migration_ledger) {
    const legRes = await safeQuery(
      "schema_migrations",
      `SELECT version::text AS version FROM supabase_migrations.schema_migrations ORDER BY version`
    );
    if (!legRes) {
      ledgerStatus = "UNREADABLE";
    } else {
      ledgerVersions = new Set(legRes.rows.map((r) => String(r.version)));
    }
  }

  const relRes = await safeQuery(
    "pg_class_rls",
    `SELECT n.nspname AS schema,
            c.relname AS "table",
            c.relrowsecurity AS "rlsEnabled",
            c.relforcerowsecurity AS "forceRls"
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname IN ('public', 'private', 'realtime', 'storage')
        AND c.relkind IN ('r', 'p')
      ORDER BY 1, 2`
  );
  const tables = relRes?.rows ?? [];

  const colRes = await safeQuery(
    "information_schema_columns",
    `SELECT table_schema AS schema,
            table_name AS "table",
            column_name AS "column",
            data_type AS "dataType",
            is_nullable AS "isNullable",
            (column_default IS NOT NULL) AS "hasDefault"
       FROM information_schema.columns
      WHERE table_schema = 'public'
      ORDER BY table_schema, table_name, ordinal_position`
  );
  const columns = colRes?.rows ?? [];

  const conRes = await safeQuery(
    "pg_constraint",
    `SELECT n.nspname AS schema,
            c.relname AS "table",
            k.conname AS name,
            k.contype AS contype,
            k.confdeltype::text AS confdeltype,
            k.convalidated AS validated,
            pg_get_constraintdef(k.oid, true) AS definition
       FROM pg_constraint k
       JOIN pg_class c ON c.oid = k.conrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname IN ('public', 'private')
      ORDER BY 1, 2, 3`
  );
  const constraints = conRes?.rows ?? [];

  const idxRes = await safeQuery(
    "pg_indexes",
    `SELECT n.nspname AS schema,
            t.relname AS "table",
            ic.relname AS name,
            ix.indisunique AS "isUnique",
            ix.indisvalid AS "isValid",
            pg_get_indexdef(ix.indexrelid) AS indexdef
       FROM pg_index ix
       JOIN pg_class ic ON ic.oid = ix.indexrelid
       JOIN pg_class t ON t.oid = ix.indrelid
       JOIN pg_namespace n ON n.oid = ic.relnamespace
      WHERE n.nspname IN ('public', 'private')
      ORDER BY 1, 2, 3`
  );
  const indexes = idxRes?.rows ?? [];

  const trigRes = await safeQuery(
    "pg_trigger",
    `SELECT tn.nspname AS schema,
            c.relname AS "table",
            tg.tgname AS name,
            fn.nspname AS "functionSchema",
            fp.proname AS "functionName",
            CASE
              WHEN (tg.tgtype & 2) <> 0 THEN 'BEFORE'
              WHEN (tg.tgtype & 64) <> 0 THEN 'INSTEAD OF'
              ELSE 'AFTER'
            END AS timing,
            ARRAY_REMOVE(ARRAY[
              CASE WHEN (tg.tgtype & 4) <> 0 THEN 'INSERT' ELSE NULL END,
              CASE WHEN (tg.tgtype & 8) <> 0 THEN 'DELETE' ELSE NULL END,
              CASE WHEN (tg.tgtype & 16) <> 0 THEN 'UPDATE' ELSE NULL END,
              CASE WHEN (tg.tgtype & 32) <> 0 THEN 'TRUNCATE' ELSE NULL END
            ], NULL) AS events
       FROM pg_trigger tg
       JOIN pg_class c ON c.oid = tg.tgrelid
       JOIN pg_namespace tn ON tn.oid = c.relnamespace
       JOIN pg_proc fp ON fp.oid = tg.tgfoid
       JOIN pg_namespace fn ON fn.oid = fp.pronamespace
      WHERE tn.nspname IN ('public', 'private')
        AND NOT tg.tgisinternal
      ORDER BY 1, 2, 3`
  );
  const triggers = trigRes?.rows ?? [];

  // Function catalog + ACLs + boolean semantic invariants ONLY (NEVER select/export p.prosrc verbatim!)
  const procRes = await safeQuery(
    "pg_proc",
    `SELECT n.nspname AS schema,
            p.proname AS name,
            pg_get_function_identity_arguments(p.oid) AS "identityArgs",
            p.prosecdef AS "securityDefiner",
            coalesce(p.proconfig::text[], '{}'::text[]) AS proconfig,
            md5(coalesce(p.prosrc, '')) AS "bodyMd5",
            ARRAY(
              SELECT r FROM unnest(ARRAY['PUBLIC', 'anon', 'authenticated', 'service_role']) AS r
              WHERE CASE
                WHEN r = 'PUBLIC' THEN EXISTS (
                  SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                   WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
                )
                ELSE has_function_privilege(r, p.oid, 'EXECUTE')
              END
            ) AS "executeRoles",
            (position('60000' in coalesce(p.prosrc, '')) > 0) AS flag_pred_60s,
            (position('1920000' in coalesce(p.prosrc, '')) > 0) AS flag_pred_1920k,
            (position('current_demo_session_workspace' in coalesce(p.prosrc, '')) > 0) AS flag_demo_ws_scope,
            (position('180000' in coalesce(p.prosrc, '')) > 0) AS flag_180s,
            (position('interval ''1 millisecond''' in coalesce(p.prosrc, '')) > 0) AS flag_ms_lease,
            (position('5760000' in coalesce(p.prosrc, '')) > 0) AS flag_5760k,
            (position('speech_model_binding' in coalesce(p.prosrc, '')) > 0) AS flag_model_binding,
            (position('ai_reserve_before_quota_window' in coalesce(p.prosrc, '')) > 0) AS flag_ai_reserve_prior,
            (coalesce(p.prosrc, '') ~* 'auth_session_id\\s+IS\\s+NULL') AS flag_null_auth_wildcard,
            (position('[0-9a-f]{8}-' in coalesce(p.prosrc, '')) > 0) AS flag_uuid_regex,
            (position('COALESCE(p_limit, 10), 25' in coalesce(p.prosrc, '')) > 0) AS flag_claim_25
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname IN ('public', 'private')
        AND p.prokind = 'f'
      ORDER BY 1, 2, 3`
  );
  const functions = (procRes?.rows ?? []).map((r) => ({
    schema: r.schema,
    name: r.name,
    identityArgs: r.identityArgs,
    securityDefiner: r.securityDefiner,
    proconfig: r.proconfig,
    bodyMd5: r.bodyMd5,
    executeRoles: r.executeRoles,
    semanticFlags: {
      hasPredecessor60sMark: Boolean(r.flag_pred_60s),
      hasPredecessor1920kReceipt: Boolean(r.flag_pred_1920k),
      hasDemoWorkspaceScope: Boolean(r.flag_demo_ws_scope),
      hasExtended180sMark: Boolean(r.flag_180s),
      hasMsLeaseInterval: Boolean(r.flag_ms_lease),
      hasExtended5760kReceipt: Boolean(r.flag_5760k),
      hasSpeechModelBinding: Boolean(r.flag_model_binding),
      callsAiReservePrior: Boolean(r.flag_ai_reserve_prior),
      noNullAuthSessionWildcard: !r.flag_null_auth_wildcard,
      hasStrictUuidObjectKeyRegex: Boolean(r.flag_uuid_regex),
      hasClaimLimit25: Boolean(r.flag_claim_25),
    },
  }));

  const grantRes = await safeQuery(
    "table_grants",
    `SELECT n.nspname || '.' || c.relname AS fqtable,
            r.role_name,
            p.priv
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       CROSS JOIN unnest(ARRAY['PUBLIC', 'anon', 'authenticated', 'service_role']) AS r(role_name)
       CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) AS p(priv)
      WHERE n.nspname IN ('public', 'private')
        AND c.relkind IN ('r', 'p')
        AND CASE
          WHEN r.role_name = 'PUBLIC' THEN EXISTS (
            SELECT 1 FROM aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
             WHERE a.grantee = 0 AND a.privilege_type = p.priv
          )
          ELSE has_table_privilege(r.role_name, c.oid, p.priv)
        END
      ORDER BY 1, 2, 3`
  );
  const tableGrants = {};
  for (const row of grantRes?.rows ?? []) {
    const tKey = String(row.fqtable).toLowerCase();
    tableGrants[tKey] ??= {};
    tableGrants[tKey][row.role_name] ??= [];
    tableGrants[tKey][row.role_name].push(row.priv);
  }

  const polRes = await safeQuery(
    "pg_policies",
    `SELECT schemaname AS schema,
            tablename AS "table",
            policyname AS name,
            permissive,
            roles::text[] AS roles,
            cmd,
            qual,
            with_check AS "withCheck"
       FROM pg_policies
      WHERE schemaname IN ('public', 'storage', 'realtime')
      ORDER BY schemaname, tablename, policyname`
  );
  const policies = polRes?.rows ?? [];

  const extRes = await safeQuery(
    "pg_extension",
    `SELECT extname AS name, extversion AS version FROM pg_extension ORDER BY extname`
  );
  const extensions = extRes?.rows ?? [];

  const bucketRes = await safeQuery(
    "storage_buckets",
    `SELECT id, public, file_size_limit, allowed_mime_types FROM storage.buckets ORDER BY id`
  );
  const buckets = bucketRes?.rows ?? [];

  // Safe aggregate seed check (counts + fixed synthetic UUIDs + is_demo flags ONLY; never PHI/names/emails)
  const relSet = new Set(tables.map((t) => `${t.schema}.${t.table}`.toLowerCase()));
  const colSet = new Set(columns.map((c) => `${c.schema}.${c.table}.${c.column}`.toLowerCase()));
  let seedEvidence = { status: "UNAVAILABLE", reason: "Required baseline tables missing for seed check." };

  const requiredSeedTables = [
    "public.workspaces",
    "public.users",
    "public.patients",
    "public.consultations",
    "public.emr_versions",
    "public.prescriptions",
    "public.documents",
    "public.family_members",
    "public.illustrative_tariffs",
  ];
  const hasSeedTables = requiredSeedTables.every((fq) => relSet.has(fq));
  if (hasSeedTables && colSet.has("public.users.is_demo") && colSet.has("public.patients.is_demo")) {
    const seedRes = await safeQuery(
      "seed_aggregate",
      `SELECT
        EXISTS(SELECT 1 FROM public.workspaces WHERE id = $1::uuid) AS "workspaceExists",
        (SELECT is_demo FROM public.workspaces WHERE id = $1::uuid) AS "workspaceIsDemo",
        (SELECT count(*)::int FROM public.users WHERE id = ANY($2::uuid[])) AS "usersMatched",
        (SELECT count(*)::int FROM public.patients WHERE id = ANY($3::uuid[])) AS "patientsMatched",
        (SELECT count(*)::int FROM public.consultations WHERE id = ANY($4::uuid[])) AS "consultationsMatched",
        (SELECT count(*)::int FROM public.emr_versions WHERE id = ANY($5::uuid[])) AS "emrVersionsMatched",
        (SELECT count(*)::int FROM public.prescriptions WHERE id = ANY($6::uuid[])) AS "prescriptionsMatched",
        (SELECT count(*)::int FROM public.documents WHERE id = ANY($7::uuid[])) AS "documentsMatched",
        (SELECT count(*)::int FROM public.family_members WHERE id = ANY($8::uuid[])) AS "familyMembersMatched",
        EXISTS(SELECT 1 FROM public.illustrative_tariffs WHERE workspace_id = $1::uuid AND version = $9) AS "tariffPresent",
        (
          (SELECT count(*)::int FROM public.users WHERE id = ANY($2::uuid[]) AND is_demo IS DISTINCT FROM true) +
          (SELECT count(*)::int FROM public.patients WHERE id = ANY($3::uuid[]) AND is_demo IS DISTINCT FROM true) +
          (SELECT count(*)::int FROM public.consultations WHERE id = ANY($4::uuid[]) AND is_demo IS DISTINCT FROM true)
        ) AS "nonDemoConflictCount"`,
      [
        SEED_EXPECTED_IDENTIFIERS.workspaceId,
        SEED_EXPECTED_IDENTIFIERS.userIds,
        SEED_EXPECTED_IDENTIFIERS.patientIds,
        SEED_EXPECTED_IDENTIFIERS.consultationIds,
        SEED_EXPECTED_IDENTIFIERS.emrVersionIds,
        SEED_EXPECTED_IDENTIFIERS.prescriptionIds,
        SEED_EXPECTED_IDENTIFIERS.documentIds,
        SEED_EXPECTED_IDENTIFIERS.familyMemberIds,
        SEED_EXPECTED_IDENTIFIERS.tariffVersion,
      ]
    );
    if (seedRes?.rows?.[0]) {
      seedEvidence = { status: "INSPECTED", ...seedRes.rows[0] };
    } else if (permissionErrors.length > 0) {
      seedEvidence = { status: "UNAVAILABLE", permissionDenied: true, reason: "Insufficient permission for aggregate seed query." };
    }
  } else if (relSet.has("public.workspaces")) {
    const wsOnly = await safeQuery(
      "seed_ws_only",
      `SELECT EXISTS(SELECT 1 FROM public.workspaces WHERE id = $1::uuid) AS "workspaceExists"`,
      [SEED_EXPECTED_IDENTIFIERS.workspaceId]
    );
    if (wsOnly && !wsOnly.rows?.[0]?.workspaceExists) {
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
  }

  const securityDefinerMissingSearchPath = functions
    .filter((f) => f.securityDefiner && !f.proconfig.some((c) => /^search_path=/i.test(c)))
    .map((f) => `${f.schema}.${f.name}(${normalizeIdentityArgTypes(f.identityArgs).join(",")})`);

  const permissivePolicies = policies
    .filter((p) => String(p.qual ?? "").trim() === "true" || String(p.withCheck ?? "").trim() === "true")
    .map((p) => `${p.schema}.${p.table}:${p.name} (${p.cmd})`);

  return {
    meta,
    ledgerStatus,
    ledgerVersions,
    detected: {
      tables,
      columns,
      constraints,
      indexes,
      triggers,
      functions,
      tableGrants,
      policies,
      extensions,
      seedEvidence,
      permissionErrors,
    },
    securityAudit: {
      tablesMissingRls: tables.filter((t) => t.schema === "public" && !t.rlsEnabled).map((t) => `${t.schema}.${t.table}`),
      tablesWithoutForceRls: tables.filter((t) => t.schema === "public" && !t.forceRls).map((t) => `${t.schema}.${t.table}`),
      realtimeMessagesRls: tables.find((t) => t.schema === "realtime" && t.table === "messages")?.rlsEnabled ?? false,
      realtimePolicies: policies
        .filter((p) => p.schema === "realtime" && p.table === "messages")
        .map((p) => ({ name: p.name, cmd: p.cmd, roles: p.roles })),
      securityDefinerMissingSearchPath,
      permissivePolicies,
      buckets,
    },
  };
}

function currentSourceSha(rootDir) {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: rootDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch {
    return null;
  }
}

/**
 * Produces a zero-credential, zero-PHI, zero-hostname public summary from a reconciliation report.
 */
export function buildSanitizedReconciliationSummary(report) {
  const counts = {
    APPLIED_MATCH: 0,
    NOT_APPLIED: 0,
    APPLIED_DRIFT: 0,
    PARTIAL_UNTRACKED: 0,
    APPLIED_UNTRACKED: 0,
    LEDGER_ONLY: 0,
    UNKNOWN: 0,
  };
  for (const m of report.migrations ?? []) {
    counts[m.classification] = (counts[m.classification] ?? 0) + 1;
  }

  const seedEntry = (report.migrations ?? []).find((m) => m.order === 15);
  const unresolvedChecks = [];
  if (report.status !== "INSPECTED") {
    unresolvedChecks.push(`Database reconciliation status: ${report.status}`);
  }
  if (report.httpBuildCheck?.status !== "VERIFIED") {
    unresolvedChecks.push(`Hosted /api/build check: ${report.httpBuildCheck?.status ?? "UNVERIFIED"}`);
  }
  for (const m of report.migrations ?? []) {
    for (const mc of m.manualOrDashboardChecks ?? []) {
      unresolvedChecks.push(`Migration ${m.version}: ${mc}`);
    }
  }

  const hasDriftOrUnknown =
    report.status !== "INSPECTED" ||
    counts.APPLIED_DRIFT > 0 ||
    counts.LEDGER_ONLY > 0 ||
    counts.UNKNOWN > 0;

  const connectionMode = report.databaseCheck?.connectionMode ?? "none";
  const ledgerStatus =
    report.databaseCheck?.ledgerStatus ??
    (report.status === "INSPECTED"
      ? report.databaseMeta?.hasMigrationLedger
        ? "PRESENT"
        : "ABSENT"
      : "UNKNOWN");

  return {
    schemaVersion: "2",
    sourceSha: report.sourceSha ?? null,
    targetProjectRef: report.targetProjectRef,
    connectionMode,
    ledgerStatus,
    remoteSchemaState:
      report.status === "INSPECTED" && connectionMode !== "none" ? "INSPECTED" : "NOT_VERIFIED",
    inspectedAt: report.inspectedAt,
    classificationTotals: counts,
    migrations: (report.migrations ?? []).map((m) => ({
      order: m.order,
      version: m.version,
      file: m.file,
      classification: m.classification,
      predecessorStateVerified: Boolean(m.predecessorStateVerified),
      inLedger: m.inLedger ?? null,
      checksPassed: m.checksPassed ?? 0,
      checksFailed: m.checksFailed ?? 0,
      checksUnknown: m.checksUnknown ?? 0,
      failedChecks: Array.isArray(m.failedChecks) ? [...m.failedChecks] : [],
      unknownChecks: Array.isArray(m.unknownChecks) ? [...m.unknownChecks] : [],
    })),
    securitySummary: report.securityAudit
      ? {
          tablesMissingRlsCount: report.securityAudit.tablesMissingRls?.length ?? 0,
          realtimeMessagesRls: Boolean(report.securityAudit.realtimeMessagesRls),
          realtimePolicyCount: report.securityAudit.realtimePolicies?.length ?? 0,
          securityDefinerMissingSearchPathCount: report.securityAudit.securityDefinerMissingSearchPath?.length ?? 0,
          permissivePoliciesCount: report.securityAudit.permissivePolicies?.length ?? 0,
        }
      : null,
    storageMetadata: (report.securityAudit?.buckets ?? []).map((b) => ({
      id: b.id,
      public: Boolean(b.public),
      fileSizeLimit: b.file_size_limit ?? null,
    })),
    seedStatus: seedEntry?.seedState ?? (report.status === "INSPECTED" ? "INSUFFICIENT_EVIDENCE" : "UNKNOWN"),
    httpBuildCheck: report.httpBuildCheck,
    unresolvedChecks,
    goNoGoStatus: hasDriftOrUnknown || report.httpBuildCheck?.status !== "VERIFIED" ? "NO_GO" : "READY_FOR_OWNER_REVIEW",
  };
}

/**
 * @param {Record<string, string | undefined>} [env]
 * @param {{ rootDir?: string; skipHttp?: boolean; httpDeps?: Record<string, unknown>; ClientCtor?: unknown }} [options]
 */
export async function runReadOnlyPreviewReconciliation(env = process.env, options = {}) {
  const rootDir = options.rootDir ?? process.cwd();
  const rolloutPlanPath = path.join(rootDir, "docs/rollout/generated-rollout-plan.json");
  const rolloutPlan = JSON.parse(readFileSync(rolloutPlanPath, "utf8"));
  const sourceSha = currentSourceSha(rootDir);
  const inspectedAt = new Date().toISOString();

  const httpCheck = options.skipHttp
    ? { status: "NOT_RUN", buildIdentity: null }
    : await probePreviewBuildHttp(TARGET_PREVIEW_ORIGIN, options.httpDeps);

  const dbCheck = validatePreviewDatabaseUrl(env.CLINIQ_PREVIEW_DATABASE_URL, TARGET_PREVIEW_REF);
  if (!dbCheck.ok) {
    const out = {
      status: dbCheck.code,
      sourceSha,
      inspectedAt,
      targetProjectRef: TARGET_PREVIEW_REF,
      targetOrigin: TARGET_PREVIEW_ORIGIN,
      readOnlyEnforced: true,
      httpBuildCheck: httpCheck,
      databaseCheck: { ok: false, code: dbCheck.code, connectionMode: "none", ledgerStatus: "UNKNOWN", message: dbCheck.message },
      migrations: classifyForwardMigrations(rolloutPlan, null, null, "UNKNOWN"),
      securityAudit: null,
      /** @type {ReturnType<typeof buildSanitizedReconciliationSummary> | null} */
      sanitizedSummary: null,
    };
    out.sanitizedSummary = buildSanitizedReconciliationSummary(out);
    return out;
  }

  const ClientCtor = options.ClientCtor ?? pg.Client;
  const client = new ClientCtor(dbCheck.pgConfig);
  try {
    await client.connect();
    await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const inspected = await queryObjectPresence(client);
    await client.query("ROLLBACK");

    const migrations = classifyForwardMigrations(
      rolloutPlan,
      inspected.ledgerVersions,
      inspected.detected,
      /** @type {'PRESENT' | 'ABSENT' | 'UNREADABLE'} */ (inspected.ledgerStatus)
    );
    const out = {
      status: "INSPECTED",
      sourceSha,
      inspectedAt,
      targetProjectRef: TARGET_PREVIEW_REF,
      targetOrigin: TARGET_PREVIEW_ORIGIN,
      readOnlyEnforced: true,
      databaseMeta: {
        databaseName: inspected.meta?.database_name ?? null,
        serverVersion: inspected.meta?.server_version ?? null,
        hasMigrationLedger: Boolean(inspected.meta?.has_migration_ledger),
        hasPreviewProvisioning: Boolean(inspected.meta?.has_preview_provisioning),
      },
      httpBuildCheck: httpCheck,
      databaseCheck: { ok: true, connectionMode: dbCheck.connectionMode, port: dbCheck.port, ledgerStatus: inspected.ledgerStatus },
      migrations,
      securityAudit: inspected.securityAudit,
      /** @type {ReturnType<typeof buildSanitizedReconciliationSummary> | null} */
      sanitizedSummary: null,
    };
    out.sanitizedSummary = buildSanitizedReconciliationSummary(out);
    return out;
  } catch (err) {
    const out = {
      status: "DB_INSPECTION_ERROR",
      sourceSha,
      inspectedAt,
      targetProjectRef: TARGET_PREVIEW_REF,
      targetOrigin: TARGET_PREVIEW_ORIGIN,
      readOnlyEnforced: true,
      httpBuildCheck: httpCheck,
      databaseCheck: {
        ok: false,
        code: "DB_INSPECTION_ERROR",
        connectionMode: dbCheck.connectionMode,
        ledgerStatus: "UNKNOWN",
        message: sanitizeReconciliationError(err),
      },
      migrations: classifyForwardMigrations(rolloutPlan, null, null, "UNKNOWN"),
      securityAudit: null,
      /** @type {ReturnType<typeof buildSanitizedReconciliationSummary> | null} */
      sanitizedSummary: null,
    };
    out.sanitizedSummary = buildSanitizedReconciliationSummary(out);
    return out;
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.end().catch(() => {});
  }
}

/**
 * Helper for isolated local PostgreSQL integration verification without duplicating pg client imports.
 * @param {string} connectionString
 */
export async function inspectLocalPostgresForTest(connectionString) {
  const parsed = new URL(connectionString);
  if (!["127.0.0.1", "localhost"].includes(parsed.hostname)) {
    throw new Error("LOCAL_ISOLATED_HOST_ONLY");
  }
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const inspected = await queryObjectPresence(client);
    await client.query("ROLLBACK");
    return inspected;
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.end().catch(() => {});
  }
}

async function main() {
  const isDryRun = process.argv.includes("--dry-run");
  const writeReport = process.argv.includes("--write-report");
  const printSummary = process.argv.includes("--summary");

  const result = isDryRun
    ? (() => {
        const dbCheck = validatePreviewDatabaseUrl(process.env.CLINIQ_PREVIEW_DATABASE_URL);
        return {
          status: dbCheck.ok ? "READY" : dbCheck.code,
          mode: "dry-run",
          sourceSha: currentSourceSha(process.cwd()),
          inspectedAt: new Date().toISOString(),
          targetProjectRef: TARGET_PREVIEW_REF,
          targetOrigin: TARGET_PREVIEW_ORIGIN,
          hasPreviewDatabaseUrl: Boolean(process.env.CLINIQ_PREVIEW_DATABASE_URL),
          databaseCheck: dbCheck.ok
            ? { ok: true, connectionMode: dbCheck.connectionMode, port: dbCheck.port }
            : { ok: false, code: dbCheck.code, connectionMode: "none", message: dbCheck.message },
          migrations: classifyForwardMigrations(null, null, null, "UNKNOWN"),
        };
      })()
    : await runReadOnlyPreviewReconciliation(process.env);

  if (isDryRun) {
    result.httpBuildCheck = await probePreviewBuildHttp(TARGET_PREVIEW_ORIGIN);
    result.sanitizedSummary = buildSanitizedReconciliationSummary(result);
  }

  if (writeReport) {
    const outDir = path.join(process.cwd(), "tests/infra/.runtime");
    if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
    writeFileSync(
      path.join(outDir, "hosted-reconciliation-report.json"),
      `${JSON.stringify(result, null, 2)}\n`,
      "utf8"
    );
    writeFileSync(
      path.join(outDir, "hosted-reconciliation-summary.json"),
      `${JSON.stringify(result.sanitizedSummary, null, 2)}\n`,
      "utf8"
    );
  }

  console.log(JSON.stringify(printSummary ? result.sanitizedSummary : result, null, 2));
  if (!isDryRun && result.status !== "INSPECTED") {
    process.exit(2);
  }
}

if (
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith("reconcile-hosted-preview.mjs")
) {
  main().catch((err) => {
    console.error(sanitizeReconciliationError(err));
    process.exit(1);
  });
}
