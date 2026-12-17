import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";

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
 * Strictly validates CLINIQ_PREVIEW_DATABASE_URL so read-only inspection can ONLY target
 * vjlbulywfkixfdsibqgc over TLS-verified PostgreSQL and refuses insecure sslmode or foreign hosts.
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
      message: `Refusing connection to host '${host}' — only verified preview target '${projectRef}' is permitted.`,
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

  return {
    ok: true,
    host,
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
 * Expected signature probes per forward migration order (1..22) in docs/rollout/generated-rollout-plan.json.
 * Object existence checks NEVER fail if a table/function is missing on an older DB.
 */
export const MIGRATION_PROBES = {
  "supabase/migrations/202610250001_reviewable_ocr.sql": {
    procs: ["public.ai_claim", "private.ai_sources_current", "private.owns_ai_thread"],
    columns: ["public.document_versions.reviewed_ocr", "public.upload_operations.reviewed_ocr"],
  },
  "supabase/migrations/202610250002_disabled_live_speech.sql": {
    procs: ["public.speech_reserve", "public.speech_result", "public.optional_capabilities"],
    columns: ["public.speech_allowances.model"],
  },
  "supabase/migrations/202610260001_bounded_speech_acceptance.sql": {
    procs: ["public.speech_result_with_raw"],
  },
  "supabase/migrations/202610260002_streamed_speech_receipt.sql": {
    procs: ["public.speech_stream_capability", "public.speech_stream_mark", "public.speech_stream_receipt"],
  },
  "supabase/migrations/202610260003_ai_raw_receipts.sql": {
    procs: ["public.ai_raw_capability", "public.ai_retain_raw"],
    columns: ["public.provider_attempts.raw_response"],
  },
  "supabase/migrations/202610270001_live_segment_checkpoints.sql": {
    procs: [
      "public.speech_stream_stage",
      "public.speech_stream_checkpoint",
      "public.speech_commit",
      "public.speech_checkpoint_capability",
    ],
  },
  "supabase/migrations/202610270002_clinical_meaning.sql": {
    procs: [
      "public.clinical_correct_source",
      "private.validate_clinical_context",
      "private.merge_clinical_context",
      "public.ai_admit",
      "public.ai_publish",
    ],
    columns: ["public.clinical_drafts.clinical_context", "public.emr_versions.clinical_context"],
  },
  "supabase/migrations/202610280001_live_quota_window.sql": {
    procs: ["public.ai_reserve"],
  },
  "supabase/migrations/202610290001_workspace_administration.sql": {
    relations: ["private.admin_operations"],
    procs: ["public.workspace_admin_view", "public.workspace_admin_mutate"],
  },
  "supabase/migrations/202610290002_authorized_research.sql": {
    relations: ["private.research_permissions", "private.research_releases"],
    procs: ["public.research_owner_view", "public.research_consent", "public.research_workspaces"],
  },
  "supabase/migrations/202610290003_source_bound_safety.sql": {
    relations: ["private.safety_reviews", "private.safety_presentations"],
    procs: ["public.clinical_safety_present", "public.clinical_safety_view", "public.clinical_safety_review"],
  },
  "supabase/migrations/202610290004_recovery_observations.sql": {
    relations: ["private.worker_observations"],
    procs: ["public.worker_observe", "public.worker_status", "public.workspace_worker_status"],
  },
  "supabase/migrations/202610290005_extended_streaming.sql": {
    procs: ["public.speech_stream_mark", "public.speech_stream_receipt"],
    note: "Extends speech streaming receipt duration window; signature overlaps 202610260002 unless ledger/definition hash is inspected.",
  },
  "supabase/migrations/202612140001_unblock_and_upgrades.sql": {
    procs: ["private.prepare_emr_version_seal", "public.match_patient_knowledge"],
    columns: ["public.emr_versions.verification_hash", "public.clinical_drafts.field_provenance"],
    indexes: ["public.idx_emr_versions_verification_hash"],
    triggers: ["trg_emr_version_prepare_seal"],
  },
  "supabase/migrations/202612140002_rich_portfolio_seed.sql": {
    seedCheck: "demoWorkspaceSeedPresent",
  },
  "supabase/migrations/202612150001_atomic_consultation_create.sql": {
    procs: ["public.create_consultation_atomic"],
    indexes: ["public.consultations_workspace_idempotency_uq"],
  },
  "supabase/migrations/202612160001_isolated_demo_sessions.sql": {
    relations: ["public.demo_sessions"],
    procs: ["public.provision_demo_session", "public.touch_demo_session", "public.cleanup_demo_session"],
  },
  "supabase/migrations/202612160002_m7_1_demo_isolation_hardening.sql": {
    relations: ["public.demo_storage_cleanup_queue"],
    columns: ["public.demo_sessions.auth_session_id"],
    procs: ["private.protect_baseline_demo_records", "private.current_demo_session_workspace"],
    triggers: ["trg_protect_baseline_patients"],
  },
  "supabase/migrations/202612160003_m7_2_session_binding.sql": {
    procs: ["public.rotate_demo_session", "private._create_demo_sandbox"],
    indexes: ["public.idx_demo_sessions_active_owner_auth_uniq"],
  },
  "supabase/migrations/202612170001_m8_realtime_auth_and_cleanup.sql": {
    procs: ["private.can_subscribe_clinic_queue", "public.claim_demo_storage_cleanup", "public.requeue_failed_demo_storage_cleanup"],
    policies: ["realtime.messages:clinic_queue_private_read"],
  },
  "supabase/migrations/202612170002_m8_1_release_gate_hardening.sql": {
    relations: ["public.demo_cleanup_operator_audit"],
    policies: ["realtime.messages:clinic_queue_private_read"],
  },
  "supabase/migrations/202612170003_m8_2_immutable_cleanup_audit.sql": {
    procs: ["private.prevent_demo_cleanup_operator_audit_mutation"],
    triggers: ["immutable_cleanup_audit", "immutable_cleanup_audit_truncate"],
  },
};

export function migrationVersionFromFile(filePath) {
  const base = path.basename(filePath);
  const match = base.match(/^(\d{12})_/);
  return match ? match[1] : null;
}

export function classifyForwardMigrations(rolloutPlan, ledgerVersions, detected) {
  const items = Array.isArray(rolloutPlan?.executionOrder) ? rolloutPlan.executionOrder : [];
  if (!detected) {
    return items.map((entry) => ({
      order: entry.order,
      file: entry.file,
      version: migrationVersionFromFile(entry.file),
      classification: "UNKNOWN",
      reason: "Hosted database inspection was not executed.",
    }));
  }

  const relSet = new Set(detected.relations ?? []);
  const procSet = new Set(detected.procs ?? []);
  const colSet = new Set(detected.columns ?? []);
  const idxSet = new Set(detected.indexes ?? []);
  const trigSet = new Set(detected.triggers ?? []);
  const polSet = new Set(detected.policies ?? []);

  return items.map((entry) => {
    const version = migrationVersionFromFile(entry.file);
    const inLedger = Boolean(ledgerVersions && version && ledgerVersions.has(version));
    const spec = MIGRATION_PROBES[entry.file] ?? {};
    const checks = [];

    for (const r of spec.relations ?? []) checks.push({ name: `rel:${r}`, present: relSet.has(r) });
    for (const p of spec.procs ?? []) checks.push({ name: `proc:${p}`, present: procSet.has(p) });
    for (const c of spec.columns ?? []) checks.push({ name: `col:${c}`, present: colSet.has(c) });
    for (const i of spec.indexes ?? []) checks.push({ name: `idx:${i}`, present: idxSet.has(i) });
    for (const t of spec.triggers ?? []) checks.push({ name: `trig:${t}`, present: trigSet.has(t) });
    for (const pol of spec.policies ?? []) checks.push({ name: `pol:${pol}`, present: polSet.has(pol) });
    if (spec.seedCheck) {
      checks.push({ name: `seed:${spec.seedCheck}`, present: Boolean(detected[spec.seedCheck]) });
    }

    const total = checks.length;
    const hitCount = checks.filter((c) => c.present).length;

    let classification = "UNKNOWN";
    let reason = "";
    if (total === 0) {
      classification = inLedger ? "APPLIED_MATCH" : "UNKNOWN";
      reason = inLedger ? "Version recorded in schema_migrations." : "No signature probes matched.";
    } else if (hitCount === total && inLedger) {
      classification = "APPLIED_MATCH";
      reason = `All ${total}/${total} signature probes present and version recorded in schema_migrations.`;
    } else if (hitCount === total && !inLedger) {
      classification = ledgerVersions ? "PARTIAL_UNTRACKED" : "APPLIED_UNTRACKED";
      reason = `All ${total}/${total} signature probes exist, but version is missing from supabase_migrations.schema_migrations.`;
    } else if (hitCount > 0 || inLedger) {
      classification = inLedger ? "APPLIED_DRIFT" : "PARTIAL_UNTRACKED";
      const missing = checks.filter((c) => !c.present).map((c) => c.name);
      reason = `${hitCount}/${total} signature probes present (${inLedger ? "in ledger" : "not in ledger"}); missing: ${missing.join(", ")}`;
    } else {
      classification = "NOT_APPLIED";
      reason = `0/${total} signature probes present and not in schema_migrations.`;
    }

    return {
      order: entry.order,
      file: entry.file,
      version,
      classification,
      inLedger,
      checksMatched: hitCount,
      checksTotal: total,
      reason,
    };
  });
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
      return {
        status: "VERIFIED",
        httpStatus: res.status,
        redirectedToSso: false,
        buildIdentity: {
          commit: json.commit ?? json.gitCommit ?? null,
          branch: json.branch ?? null,
          builtAt: json.builtAt ?? null,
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

async function queryObjectPresence(client) {
  const identityRes = await client.query(
    `SELECT current_database() AS database_name,
            current_setting('server_version') AS server_version,
            to_regclass('supabase_migrations.schema_migrations') IS NOT NULL AS has_migration_ledger,
            to_regclass('private.preview_provisioning') IS NOT NULL AS has_preview_provisioning`
  );
  const meta = identityRes.rows[0] ?? {};

  let ledgerVersions = null;
  if (meta.has_migration_ledger) {
    const legRes = await client.query(`SELECT version::text AS version FROM supabase_migrations.schema_migrations ORDER BY version`);
    ledgerVersions = new Set(legRes.rows.map((r) => String(r.version)));
  }

  const relRes = await client.query(
    `SELECT n.nspname || '.' || c.relname AS fqname, c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS force_rls
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('public', 'private', 'realtime') AND c.relkind IN ('r', 'p')`
  );
  const relations = relRes.rows.map((r) => r.fqname);
  const rlsSummary = relRes.rows;

  const procRes = await client.query(
    `SELECT n.nspname || '.' || p.proname AS fqname,
            p.prosecdef AS security_definer,
            coalesce(p.proconfig::text[], '{}') AS proconfig,
            pg_get_function_identity_arguments(p.oid) AS args
     FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname IN ('public', 'private') AND p.prokind = 'f'`
  );
  const procs = procRes.rows.map((r) => r.fqname);
  const securityDefinerMissingSearchPath = procRes.rows
    .filter((r) => r.security_definer && !r.proconfig.some((c) => /^search_path=/i.test(c)))
    .map((r) => `${r.fqname}(${r.args})`);

  const colRes = await client.query(
    `SELECT table_schema || '.' || table_name || '.' || column_name AS fqcol
     FROM information_schema.columns
     WHERE table_schema = 'public'`
  );
  const columns = colRes.rows.map((r) => r.fqcol);

  const idxRes = await client.query(
    `SELECT schemaname || '.' || indexname AS fqidx FROM pg_indexes WHERE schemaname = 'public'`
  );
  const indexes = idxRes.rows.map((r) => r.fqidx);

  const trigRes = await client.query(
    `SELECT DISTINCT trigger_name FROM information_schema.triggers WHERE event_object_schema IN ('public', 'private')`
  );
  const triggers = trigRes.rows.map((r) => r.trigger_name);

  const polRes = await client.query(
    `SELECT schemaname, tablename, policyname, cmd, qual, with_check
     FROM pg_policies
     WHERE schemaname IN ('public', 'storage', 'realtime')`
  );
  const policies = polRes.rows.map((r) => `${r.schemaname}.${r.tablename}:${r.policyname}`);
  const permissivePolicies = polRes.rows
    .filter((r) => String(r.qual ?? "").trim() === "true" || String(r.with_check ?? "").trim() === "true")
    .map((r) => `${r.schemaname}.${r.tablename}:${r.policyname} (${r.cmd})`);

  const bucketRes = await client.query(
    `SELECT id, public, file_size_limit FROM storage.buckets ORDER BY id`
  );

  let demoWorkspaceSeedPresent = false;
  if (relations.includes("public.workspaces")) {
    const seedRes = await client.query(
      `SELECT exists(SELECT 1 FROM public.workspaces WHERE id = '10000000-0000-4000-8000-000000000001') AS present`
    );
    demoWorkspaceSeedPresent = Boolean(seedRes.rows[0]?.present);
  }

  return {
    meta,
    ledgerVersions,
    detected: {
      relations,
      procs,
      columns,
      indexes,
      triggers,
      policies,
      demoWorkspaceSeedPresent,
    },
    securityAudit: {
      tablesMissingRls: rlsSummary.filter((r) => r.fqname.startsWith("public.") && !r.rls_enabled).map((r) => r.fqname),
      realtimeMessagesRls: rlsSummary.find((r) => r.fqname === "realtime.messages")?.rls_enabled ?? false,
      realtimePolicies: polRes.rows
        .filter((r) => r.schemaname === "realtime" && r.tablename === "messages")
        .map((r) => ({ policyname: r.policyname, cmd: r.cmd })),
      securityDefinerMissingSearchPath,
      permissivePolicies,
      buckets: bucketRes.rows,
    },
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

  const httpCheck = options.skipHttp
    ? { status: "NOT_RUN", buildIdentity: null }
    : await probePreviewBuildHttp(TARGET_PREVIEW_ORIGIN, options.httpDeps);

  const dbCheck = validatePreviewDatabaseUrl(env.CLINIQ_PREVIEW_DATABASE_URL, TARGET_PREVIEW_REF);
  if (!dbCheck.ok) {
    return {
      status: dbCheck.code,
      targetProjectRef: TARGET_PREVIEW_REF,
      targetOrigin: TARGET_PREVIEW_ORIGIN,
      readOnlyEnforced: true,
      httpBuildCheck: httpCheck,
      databaseCheck: { ok: false, code: dbCheck.code, message: dbCheck.message },
      migrations: classifyForwardMigrations(rolloutPlan, null, null),
      securityAudit: null,
    };
  }

  const ClientCtor = options.ClientCtor ?? pg.Client;
  const client = new ClientCtor(dbCheck.pgConfig);
  try {
    await client.connect();
    await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const inspected = await queryObjectPresence(client);
    await client.query("ROLLBACK");

    const migrations = classifyForwardMigrations(rolloutPlan, inspected.ledgerVersions, inspected.detected);
    return {
      status: "INSPECTED",
      targetProjectRef: TARGET_PREVIEW_REF,
      targetOrigin: TARGET_PREVIEW_ORIGIN,
      readOnlyEnforced: true,
      databaseMeta: inspected.meta,
      httpBuildCheck: httpCheck,
      databaseCheck: { ok: true, host: dbCheck.host, port: dbCheck.port },
      migrations,
      securityAudit: inspected.securityAudit,
    };
  } catch (err) {
    return {
      status: "DB_INSPECTION_ERROR",
      targetProjectRef: TARGET_PREVIEW_REF,
      targetOrigin: TARGET_PREVIEW_ORIGIN,
      readOnlyEnforced: true,
      httpBuildCheck: httpCheck,
      databaseCheck: { ok: false, code: "DB_INSPECTION_ERROR", message: sanitizeReconciliationError(err) },
      migrations: classifyForwardMigrations(rolloutPlan, null, null),
      securityAudit: null,
    };
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.end().catch(() => {});
  }
}

async function main() {
  const isDryRun = process.argv.includes("--dry-run");
  const writeReport = process.argv.includes("--write-report");

  const result = isDryRun
    ? {
        status: validatePreviewDatabaseUrl(process.env.CLINIQ_PREVIEW_DATABASE_URL).ok ? "READY" : "BLOCKED_CREDENTIALS",
        mode: "dry-run",
        targetProjectRef: TARGET_PREVIEW_REF,
        targetOrigin: TARGET_PREVIEW_ORIGIN,
        hasPreviewDatabaseUrl: Boolean(process.env.CLINIQ_PREVIEW_DATABASE_URL),
        httpBuildCheck: await probePreviewBuildHttp(TARGET_PREVIEW_ORIGIN),
      }
    : await runReadOnlyPreviewReconciliation(process.env);

  if (writeReport) {
    const outDir = path.join(process.cwd(), "tests/infra/.runtime");
    if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
    writeFileSync(
      path.join(outDir, "hosted-reconciliation-report.json"),
      `${JSON.stringify(result, null, 2)}\n`,
      "utf8"
    );
  }

  console.log(JSON.stringify(result, null, 2));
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
