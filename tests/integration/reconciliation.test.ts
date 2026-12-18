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
    expect(classified).toHaveLength(22);

    for (const m of classified.filter((x) => x.order !== 15)) {
      if (m.order === 16) {
        // 202612150001 only revoked FROM PUBLIC, leaving Supabase default EXECUTE grants for anon & authenticated
        expect(m.failedChecks).toEqual([
          "fn:public.create_consultation_atomic(uuid,uuid,uuid,text,text,text,uuid,text,jsonb,uuid,text,text,timestamptz,text):forbidden_grant(anon)",
          "fn:public.create_consultation_atomic(uuid,uuid,uuid,text,text,text,uuid,text,jsonb,uuid,text,text,timestamptz,text):forbidden_grant(authenticated)",
        ]);
        expect(m.classification).toBe("PARTIAL_UNTRACKED");
      } else if (!hasRealtimeMessages && (m.order === 20 || m.order === 21)) {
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
});
