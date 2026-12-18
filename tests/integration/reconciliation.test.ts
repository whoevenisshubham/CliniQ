import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { container, localConfiguration, root, sql } from "../../scripts/local-supabase.mjs";
import {
  classifyForwardMigrations,
  inspectLocalPostgresForTest,
} from "../../scripts/reconcile-hosted-preview.mjs";

const config = localConfiguration();
const hasRealtimeMessages = sql("select to_regclass('realtime.messages') is not null") === "t";
const rolloutPlan = JSON.parse(
  readFileSync(path.join(root, "docs/rollout/generated-rollout-plan.json"), "utf8")
);

describe("M8.4.1 Read-only SQL & PostgreSQL catalog reconciliation against real isolated Supabase", () => {
  it("executes hosted-reconciliation-readonly.sql and optional-preservation-snapshot.sql cleanly under READ ONLY", () => {
    const reconSql = readFileSync(path.join(root, "scripts/hosted-reconciliation-readonly.sql"), "utf8");
    const reconOut = sql(reconSql);
    expect(reconOut).toContain("postgres");
    expect(reconOut).toContain("demo_cleanup_operator_audit");
    if (hasRealtimeMessages) {
      expect(reconOut).toContain("clinic_queue_private_read");
    }

    const snapSql = readFileSync(path.join(root, "scripts/optional-preservation-snapshot.sql"), "utf8");
    const snapOut = sql(snapSql);
    expect(snapOut).toContain("INCLUDED");
    expect(snapOut).toContain("ai_sources_current");
  });

  it("verifies applied schema migrations pass catalog/security probes and unapplied seed reports NOT_APPLIED", async () => {
    const dbUrl = config.DB_URL || "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
    const inspected = await inspectLocalPostgresForTest(dbUrl);

    const classified = classifyForwardMigrations(
      rolloutPlan,
      inspected.ledgerVersions,
      inspected.detected,
      inspected.ledgerStatus as "PRESENT" | "ABSENT" | "UNREADABLE"
    );
    expect(classified).toHaveLength(23);

    for (const m of classified.filter((x) => x.order !== 15)) {
      if (!hasRealtimeMessages && (m.order === 20 || m.order === 21)) {
        // tests/infra/supabase/config.toml sets [realtime] enabled = false, so realtime.messages does not exist locally
        expect(m.failedChecks).toEqual(["policy:realtime.messages:clinic_queue_private_read:missing"]);
        expect(m.classification).toBe("PARTIAL_UNTRACKED");
      } else {
        expect(m.failedChecks, `Unexpected failures for ${m.file}: ${m.failedChecks.join(", ")}`).toEqual([]);
        expect(m.classification).toBe("APPLIED_UNTRACKED");
      }
    }

    // Order 15 (202612140002_rich_portfolio_seed.sql) is NOT applied in prepare-isolated
    const seedRow = classified.find((x) => x.order === 15);
    expect(seedRow?.classification).toBe("NOT_APPLIED");
    expect(seedRow?.seedState).toBe("SEED_ABSENT");
  });

  it("verifies effective privilege matrix and metadata for public.create_consultation_atomic in isolated PostgreSQL", () => {
    const fnRows = sql(`
      SELECT json_build_object(
        'overload_count', (
          SELECT count(*) FROM pg_proc p
          JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public' AND p.proname = 'create_consultation_atomic'
        ),
        'identity_args', pg_get_function_identity_arguments(p.oid),
        'prosecdef', p.prosecdef,
        'proconfig', p.proconfig,
        'public_exec', EXISTS (
          SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
          WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE'
        ),
        'anon_exec', has_function_privilege('anon', p.oid, 'EXECUTE'),
        'authenticated_exec', has_function_privilege('authenticated', p.oid, 'EXECUTE'),
        'service_role_exec', has_function_privilege('service_role', p.oid, 'EXECUTE')
      )::text
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'create_consultation_atomic';
    `);

    const parsed = JSON.parse(fnRows);
    expect(parsed.overload_count).toBe(1);
    expect(parsed.identity_args).toBe(
      "p_patient_id uuid, p_doctor_id uuid, p_workspace_id uuid, p_consultation_type text, p_chief_complaint text, p_mode text, p_actor_id uuid, p_actor_role text, p_snapshot jsonb, p_audit_id uuid, p_audit_hash text, p_previous_hash text, p_started_at timestamp with time zone, p_idempotency_key text"
    );
    expect(parsed.prosecdef).toBe(true);
    expect(parsed.proconfig).toEqual(["search_path=public, pg_temp"]);
    expect(parsed.public_exec).toBe(false);
    expect(parsed.anon_exec).toBe(false);
    expect(parsed.authenticated_exec).toBe(false);
    expect(parsed.service_role_exec).toBe(true);
  });

  it("executes optional-rollout-preflight.sql and optional-rollout-postflight.sql safely across absent, partial, and complete optional schemas under READ ONLY", () => {
    const preflightSql = readFileSync(path.join(root, "scripts/optional-rollout-preflight.sql"), "utf8");
    const postflightSql = readFileSync(path.join(root, "scripts/optional-rollout-postflight.sql"), "utf8");

    // 1. Complete isolated schema (including storage.buckets, baseline, optional schema, order-23 corrected grants)
    const livePreflight = sql(preflightSql);
    expect(livePreflight).toContain("clinical-documents");
    const livePostflight = sql(postflightSql);
    expect(livePostflight).toContain("create_consultation_atomic");
    expect(livePostflight).toContain("optional_capabilities");

    // 2. Disposable database inside isolated container: empty -> partial -> order-23 drifted -> order-23 corrected + READ ONLY & permission error checks
    const testDb = "cliniq_m85a_sql_test";
    const runOnDb = (db: string, query: string) =>
      execFileSync(
        "docker",
        ["exec", "-i", container, "psql", "-X", "-q", "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1", "-At"],
        { input: query, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }
      ).trim();

    sql(`DROP DATABASE IF EXISTS ${testDb};`);
    sql(`CREATE DATABASE ${testDb};`);
    try {
      // (a) Absent optional tables, absent optional functions, absent storage.buckets
      const emptyPre = runOnDb(testDb, preflightSql);
      expect(emptyPre).toContain("STORAGE_BUCKETS_ABSENT");
      const emptyPost = runOnDb(testDb, postflightSql);
      expect(emptyPost).toContain("ABSENT");
      expect(emptyPost).toContain("STORAGE_BUCKETS_ABSENT");

      // (b) Partial schema: create public.consultations + create_consultation_atomic WITHOUT order-23 revoke (drifted)
      runOnDb(
        testDb,
        `
        CREATE SCHEMA IF NOT EXISTS private;
        CREATE FUNCTION private.validate_clinical_snapshot(s jsonb) RETURNS void LANGUAGE plpgsql AS $$ BEGIN END; $$;
        CREATE TABLE public.consultations (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          patient_id uuid, doctor_id uuid, workspace_id uuid,
          consultation_type text, chief_complaint text, mode text,
          status text, started_at timestamptz, consent_recorded boolean, revision integer
        );
        CREATE TABLE public.clinical_drafts (consultation_id uuid, revision integer, snapshot jsonb, provenance jsonb, updated_by uuid);
        CREATE TABLE public.audit_log (id uuid, consultation_id uuid, event_type text, actor_id uuid, actor_role text, payload jsonb, timestamp timestamptz, hash text, previous_hash text, workspace_id uuid, sequence_no integer, event_version integer);
        CREATE FUNCTION public.create_consultation_atomic(
          p_patient_id uuid, p_doctor_id uuid, p_workspace_id uuid, p_consultation_type text, p_chief_complaint text, p_mode text,
          p_actor_id uuid, p_actor_role text, p_snapshot jsonb, p_audit_id uuid, p_audit_hash text, p_previous_hash text, p_started_at timestamptz, p_idempotency_key text DEFAULT NULL
        ) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$ BEGIN RETURN '{}'::jsonb; END; $$;
        REVOKE ALL ON FUNCTION public.create_consultation_atomic(uuid,uuid,uuid,text,text,text,uuid,text,jsonb,uuid,text,text,timestamptz,text) FROM PUBLIC;
        GRANT EXECUTE ON FUNCTION public.create_consultation_atomic(uuid,uuid,uuid,text,text,text,uuid,text,jsonb,uuid,text,text,timestamptz,text) TO anon, authenticated, service_role;
        `
      );
      const driftedPost = runOnDb(testDb, postflightSql);
      expect(driftedPost).toContain("create_consultation_atomic(");
      expect(driftedPost).toContain("|f|t|t|t"); // public_execute=f, anon=t, authenticated=t, service_role=t

      // (c) Apply order-23 revoke => corrected matrix (f|f|f|t)
      const m23Sql = readFileSync(
        path.join(root, "supabase/migrations/202612180001_revoke_public_consultation_rpc_execute.sql"),
        "utf8"
      );
      runOnDb(testDb, m23Sql);
      const fixedPost = runOnDb(testDb, postflightSql);
      expect(fixedPost).toContain("|f|f|f|t"); // public_execute=f, anon=f, authenticated=f, service_role=t

      // (d) Read-only transaction enforcement & rollback after error (no writes)
      expect(() =>
        runOnDb(
          testDb,
          "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY; CREATE TABLE public.should_fail(x int); ROLLBACK;"
        )
      ).toThrow(/read-only transaction/i);

      // (e) Permission error on restricted role
      expect(() =>
        runOnDb(testDb, "BEGIN; SET LOCAL ROLE anon; SELECT * FROM pg_authid; ROLLBACK;")
      ).toThrow(/permission denied/i);

      // (f) M8.6: Order 16 closes PUBLIC/anon/authenticated EXECUTE immediately (before order 23)
      const m16Sql = readFileSync(
        path.join(root, "supabase/migrations/202612150001_atomic_consultation_create.sql"),
        "utf8"
      );
      runOnDb(testDb, "DROP FUNCTION public.create_consultation_atomic(uuid,uuid,uuid,text,text,text,uuid,text,jsonb,uuid,text,text,timestamptz,text);");
      runOnDb(testDb, m16Sql);
      const m16Post = runOnDb(testDb, postflightSql);
      expect(m16Post).toContain("|f|f|f|t");

      // (g) M8.6: Verify Supabase CLI migration repair --status applied initializes missing ledger safely without rerunning SQL
      const dbUrl = `postgresql://postgres:postgres@127.0.0.1:54322/${testDb}`;
      const repairVersions = [
        "202610250001", "202610250002", "202610260001", "202610260002", "202610260003",
        "202610270001", "202610270002", "202610280001", "202610290001", "202610290002",
        "202610290003", "202610290004", "202612140001", "202612140002",
      ];
      execFileSync(
        "npx",
        ["supabase", "migration", "repair", "--status", "applied", "--db-url", dbUrl, ...repairVersions],
        { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
      );
      const recordedCount = runOnDb(
        testDb,
        "SELECT count(*)::int FROM supabase_migrations.schema_migrations;"
      );
      expect(Number(recordedCount)).toBe(14);
    } finally {
      sql(`DROP DATABASE IF EXISTS ${testDb};`);
    }
  });

  it("rehearses Test A (14-version Group A) and Test B (13 baseline + 14 forward = 27 versions) with Supabase CLI migration list on disposable local DBs", () => {
    const dbA = "cliniq_m86_test_a";
    const dbB = "cliniq_m86_test_b";
    const dbC = "cliniq_m86_test_c";
    const legacy4 = ["001", "002", "003", "004"];
    const baseline13 = [
      "202610230001", "202610230002", "202610230003", "202610230004", "202610230005",
      "202610230006", "202610230007", "202610230008", "202610230009", "202610230010",
      "202610230011", "202610230012", "202610240001",
    ];
    const forward14 = [
      "202610250001", "202610250002", "202610260001", "202610260002", "202610260003",
      "202610270001", "202610270002", "202610280001", "202610290001", "202610290002",
      "202610290003", "202610290004", "202612140001", "202612140002",
    ];
    const expectedPending9 = [
      "202610290005", "202612150001", "202612160001", "202612160002",
      "202612160003", "202612170001", "202612170002", "202612170003", "202612180001",
    ];

    const parsePendingVersions = (listOutput: string) => {
      return listOutput
        .trim()
        .split(/\r?\n/)
        .map((line) => {
          const m = line.match(/^\s*[|│]?\s*`?\s*([0-9]+)\s*`?\s*[|│]\s*`?\s*([0-9]*)\s*`?\s*[|│]/);
          return m ? [m[1], m[2]] : [];
        })
        .filter((cols) => cols.length === 2 && cols[1] === "")
        .map((cols) => cols[0]);
    };

    sql(`DROP DATABASE IF EXISTS ${dbA};`);
    sql(`DROP DATABASE IF EXISTS ${dbB};`);
    sql(`DROP DATABASE IF EXISTS ${dbC};`);
    sql(`CREATE DATABASE ${dbA};`);
    sql(`CREATE DATABASE ${dbB};`);
    sql(`CREATE DATABASE ${dbC};`);
    try {
      const urlA = `postgresql://postgres:postgres@127.0.0.1:54322/${dbA}`;
      execFileSync("npx", ["supabase", "migration", "repair", "--status", "applied", "--db-url", urlA, ...forward14], {
        cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
      });
      const listA = execFileSync("npx", ["supabase", "migration", "list", "--db-url", urlA], {
        cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
      });
      const pendingA = parsePendingVersions(listA);
      for (const b of baseline13) {
        expect(pendingA).toContain(b);
      }
      for (const l of legacy4) {
        expect(pendingA).toContain(l);
      }

      const urlB = `postgresql://postgres:postgres@127.0.0.1:54322/${dbB}`;
      execFileSync("npx", ["supabase", "migration", "repair", "--status", "applied", "--db-url", urlB, ...baseline13, ...forward14], {
        cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
      });
      const listB = execFileSync("npx", ["supabase", "migration", "list", "--db-url", urlB], {
        cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
      });
      const pendingB = parsePendingVersions(listB);
      // Proves 001..004 (5 files, with 002 appearing twice) are NOT ignored by CLI 2.122.0
      expect(pendingB).toEqual(["001", "002", "002", "003", "004", ...expectedPending9]);

      const urlC = `postgresql://postgres:postgres@127.0.0.1:54322/${dbC}`;
      execFileSync("npx", ["supabase", "migration", "repair", "--status", "applied", "--db-url", urlC, ...legacy4, ...baseline13, ...forward14], {
        cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
      });
      const listC = execFileSync("npx", ["supabase", "migration", "list", "--db-url", urlC], {
        cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
      });
      const pendingC = parsePendingVersions(listC);
      // Proves duplicate 002 prefix leaves one 002 permanently pending even after repairing 001..004
      expect(pendingC).toEqual(["002", ...expectedPending9]);

      // Clean-workdir staging (36 timestamped 2026*.sql files, excluding 001..004) against dbB (27 applied)
      const cleanWorkdir = mkdtempSync(path.join(tmpdir(), "cliniq-m86-"));
      try {
        const cleanMigDir = path.join(cleanWorkdir, "supabase", "migrations");
        mkdirSync(cleanMigDir, { recursive: true });
        const srcMigDir = path.join(root, "supabase", "migrations");
        for (const f of readdirSync(srcMigDir)) {
          if (f.startsWith("2026") && f.endsWith(".sql")) {
            cpSync(path.join(srcMigDir, f), path.join(cleanMigDir, f));
          }
        }
        const listClean = execFileSync("npx", ["supabase", "migration", "list", "--workdir", cleanWorkdir, "--db-url", urlB], {
          cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
        });
        const pendingClean = parsePendingVersions(listClean);
        expect(pendingClean).toEqual(expectedPending9);
      } finally {
        rmSync(cleanWorkdir, { recursive: true, force: true });
      }
    } finally {
      sql(`DROP DATABASE IF EXISTS ${dbA};`);
      sql(`DROP DATABASE IF EXISTS ${dbB};`);
      sql(`DROP DATABASE IF EXISTS ${dbC};`);
    }
  });
});
