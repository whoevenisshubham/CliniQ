import { describe, expect, it, vi } from "vitest";
import {
  classifyForwardMigrations,
  probePreviewBuildHttp,
  runReadOnlyPreviewReconciliation,
  validatePreviewDatabaseUrl,
  TARGET_PREVIEW_REF,
} from "../../scripts/reconcile-hosted-preview.mjs";

describe("M8.4 hosted preview read-only reconciliation guards & migration classifier", () => {
  it("refuses missing, foreign, local, unauthenticated, or insecure sslmode preview DB URLs", () => {
    expect(validatePreviewDatabaseUrl("")).toMatchObject({ ok: false, code: "BLOCKED_CREDENTIALS" });
    expect(validatePreviewDatabaseUrl("http://not-postgres")).toMatchObject({ ok: false, code: "INVALID_PROTOCOL" });
    expect(
      validatePreviewDatabaseUrl("postgresql://postgres:secret@127.0.0.1:54322/postgres")
    ).toMatchObject({ ok: false, code: "TARGET_PROJECT_MISMATCH" });
    expect(
      validatePreviewDatabaseUrl("postgresql://postgres:secret@db.otherprojectref12345.supabase.co:5432/postgres")
    ).toMatchObject({ ok: false, code: "TARGET_PROJECT_MISMATCH" });
    expect(
      validatePreviewDatabaseUrl(`postgresql://postgres:secret@db.${TARGET_PREVIEW_REF}.supabase.co:5432/postgres?sslmode=disable`)
    ).toMatchObject({ ok: false, code: "INSECURE_SSL_MODE" });
    expect(
      validatePreviewDatabaseUrl(`postgresql://postgres:secret@db.${TARGET_PREVIEW_REF}.supabase.co:5432/postgres?sslmode=no-verify`)
    ).toMatchObject({ ok: false, code: "INSECURE_SSL_MODE" });

    const validPooler = validatePreviewDatabaseUrl(
      `postgresql://postgres.${TARGET_PREVIEW_REF}:secret@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require`
    );
    expect(validPooler.ok).toBe(true);
    expect(validPooler.pgConfig?.ssl).toEqual({
      rejectUnauthorized: true,
      servername: "aws-0-ap-south-1.pooler.supabase.com",
    });
  });

  it("classifies /api/build HTTP 302 Vercel SSO separately from verified JSON build output", async () => {
    const ssoRes = await probePreviewBuildHttp("https://cliniqplus.vercel.app", {
      fetcher: vi.fn(async () =>
        new Response("", {
          status: 302,
          headers: { location: "https://vercel.com/sso-api?url=https%3A%2F%2Fcliniqplus.vercel.app%2Fapi%2Fbuild" },
        })
      ),
    });
    expect(ssoRes).toMatchObject({ status: "BLOCKED_VERCEL_SSO", redirectedToSso: true, httpStatus: 302 });

    const okRes = await probePreviewBuildHttp("https://cliniqplus.vercel.app", {
      fetcher: vi.fn(async () =>
        new Response(JSON.stringify({ commit: "d6f94de", branch: "codex/v2-containment" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      ),
    });
    expect(okRes).toMatchObject({
      status: "VERIFIED",
      buildIdentity: { commit: "d6f94de", branch: "codex/v2-containment" },
    });
  });

  it("classifies migrations honestly as APPLIED_MATCH, APPLIED_UNTRACKED, PARTIAL_UNTRACKED, NOT_APPLIED, and UNKNOWN", () => {
    const fakePlan = {
      executionOrder: [
        { order: 14, file: "supabase/migrations/202612140001_unblock_and_upgrades.sql" },
        { order: 16, file: "supabase/migrations/202612150001_atomic_consultation_create.sql" },
        { order: 17, file: "supabase/migrations/202612160001_isolated_demo_sessions.sql" },
        { order: 21, file: "supabase/migrations/202612170002_m8_1_release_gate_hardening.sql" },
      ],
    };

    expect(
      classifyForwardMigrations(fakePlan, null, null).every(
        (m: { classification: string }) => m.classification === "UNKNOWN"
      )
    ).toBe(true);

    const out = classifyForwardMigrations(fakePlan, new Set(["202612150001"]), {
      relations: ["public.demo_sessions"],
      procs: [
        "private.prepare_emr_version_seal",
        "public.match_patient_knowledge",
        "public.create_consultation_atomic",
        "public.provision_demo_session",
        "public.touch_demo_session",
        "public.cleanup_demo_session",
      ],
      columns: ["public.emr_versions.verification_hash", "public.clinical_drafts.field_provenance"],
      indexes: ["public.idx_emr_versions_verification_hash", "public.consultations_workspace_idempotency_uq"],
      triggers: ["trg_emr_version_prepare_seal"],
      policies: [],
    });

    expect(out[0]).toMatchObject({ order: 14, classification: "PARTIAL_UNTRACKED" });
    expect(out[1]).toMatchObject({ order: 16, classification: "APPLIED_MATCH" });
    expect(out[2]).toMatchObject({ order: 17, classification: "PARTIAL_UNTRACKED" });
    expect(out[3]).toMatchObject({ order: 21, classification: "NOT_APPLIED" });
  });

  it("stops cleanly with BLOCKED_CREDENTIALS without DB calls when CLINIQ_PREVIEW_DATABASE_URL is absent", async () => {
    const out = await runReadOnlyPreviewReconciliation({}, { skipHttp: true });
    expect(out.status).toBe("BLOCKED_CREDENTIALS");
    expect(out.readOnlyEnforced).toBe(true);
    expect(out.migrations).toHaveLength(22);
    expect(
      out.migrations.every((m: { classification: string }) => m.classification === "UNKNOWN")
    ).toBe(true);
  });

  it("executes strictly inside REPEATABLE READ READ ONLY and ends cleanly with ROLLBACK", async () => {
    const executedSql: string[] = [];
    class MockPgClient {
      async connect() {}
      async query(sql: string) {
        executedSql.push(sql.trim().split("\n")[0]);
        if (sql.includes("has_migration_ledger")) {
          return {
            rows: [
              {
                database_name: "postgres",
                server_version: "15.8",
                has_migration_ledger: true,
                has_preview_provisioning: false,
              },
            ],
          };
        }
        if (sql.includes("schema_migrations")) {
          return { rows: [{ version: "202612150001" }] };
        }
        if (sql.includes("pg_policies")) {
          return { rows: [] };
        }
        if (sql.includes("storage.buckets")) {
          return { rows: [{ id: "clinical-documents", public: false, file_size_limit: 10485760 }] };
        }
        return { rows: [] };
      }
      async end() {}
    }

    const out = await runReadOnlyPreviewReconciliation(
      {
        CLINIQ_PREVIEW_DATABASE_URL: `postgresql://postgres:secret@db.${TARGET_PREVIEW_REF}.supabase.co:5432/postgres?sslmode=require`,
      },
      { skipHttp: true, ClientCtor: MockPgClient }
    );

    expect(out.status).toBe("INSPECTED");
    expect(executedSql[0]).toBe("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    expect(executedSql[executedSql.length - 1]).toBe("ROLLBACK");
    expect(out.migrations.find((m: { order: number }) => m.order === 16)?.classification).toBe("APPLIED_DRIFT");
    expect(out.migrations.find((m: { order: number }) => m.order === 22)?.classification).toBe("NOT_APPLIED");
  });
});
