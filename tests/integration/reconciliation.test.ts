import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { localConfiguration, root, sql } from "../../scripts/local-supabase.mjs";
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
});
