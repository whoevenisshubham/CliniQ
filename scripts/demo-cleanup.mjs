import { createClient } from "@supabase/supabase-js";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

const ALLOWED_PREVIEW_REFS = new Set(["vjlbulywfkixfdsibqgc"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function loadEnvLocal() {
  const envPath = path.join(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    const v = t.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[k]) process.env[k] = v;
  }
}

export function parseCleanupCliArgs(argv: string[]) {
  let dryRun = true;
  let apply = false;
  let projectRef = "";
  let confirmRef = "";
  let ids: string[] = [];

  for (const arg of argv) {
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--apply") {
      apply = true;
      dryRun = false;
    } else if (arg.startsWith("--project-ref=")) {
      projectRef = arg.slice("--project-ref=".length).trim();
    } else if (arg.startsWith("--confirm-ref=")) {
      confirmRef = arg.slice("--confirm-ref=".length).trim();
    } else if (arg.startsWith("--ids=")) {
      const rawIds = arg.slice("--ids=".length).split(",").map((s) => s.trim()).filter(Boolean);
      const invalid = rawIds.filter((id) => !UUID_RE.test(id));
      if (invalid.length > 0) {
        throw new Error(`INVALID_UUID_IDS:${invalid.join(",")}`);
      }
      if (new Set(rawIds).size !== rawIds.length) {
        throw new Error("DUPLICATE_IDS_REJECTED");
      }
      ids = rawIds;
    } else {
      throw new Error(`UNKNOWN_CLI_FLAG:${arg}`);
    }
  }

  if (!projectRef) {
    throw new Error("PROJECT_REF_REQUIRED");
  }
  if (!ALLOWED_PREVIEW_REFS.has(projectRef)) {
    throw new Error(`UNALLOWED_PROJECT_REF:${projectRef}`);
  }
  if (apply) {
    if (confirmRef !== projectRef) {
      throw new Error("CONFIRM_REF_MISMATCH");
    }
    if (ids.length === 0) {
      throw new Error("EXPLICIT_IDS_REQUIRED");
    }
  }

  return { dryRun, apply, projectRef, confirmRef, ids };
}

export function extractSupabaseProjectRef(supabaseUrl: string | undefined): string | null {
  if (!supabaseUrl) return null;
  try {
    const parsed = new URL(supabaseUrl);
    const match = parsed.hostname.match(/^([a-z0-9-]+)\.supabase\.co$/i);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

async function main() {
  loadEnvLocal();
  const opts = parseCleanupCliArgs(process.argv.slice(2));
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("MISSING_SUPABASE_CREDENTIALS");
  }

  const configuredRef = extractSupabaseProjectRef(url);
  if (!configuredRef || configuredRef !== opts.projectRef) {
    throw new Error(`CONFIGURED_URL_REF_MISMATCH:${configuredRef ?? "unknown"}!=${opts.projectRef}`);
  }

  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: failedRows, error: qErr } = await admin
    .from("demo_storage_cleanup_queue")
    .select("id,session_id,workspace_id,bucket_id,status,attempts,error_code,created_at")
    .eq("status", "failed")
    .order("created_at", { ascending: true })
    .limit(50);

  if (qErr) {
    throw new Error("QUERY_CLEANUP_QUEUE_FAILED");
  }

  if (!opts.apply) {
    console.log(JSON.stringify({
      mode: "dry-run",
      targetProjectRef: opts.projectRef,
      failedItems: (failedRows ?? []).length,
      items: (failedRows ?? []).map((r) => ({
        id: r.id,
        sessionId: r.session_id,
        workspaceId: r.workspace_id,
        attempts: r.attempts,
        errorCode: r.error_code,
      })),
    }, null, 2));
    return;
  }

  const { data: requeued, error: rErr } = await admin.rpc("requeue_failed_demo_storage_cleanup", {
    p_item_ids: opts.ids,
    p_recovery_reason: "OPERATOR_RETRY",
    p_operator_source: "cli",
  });
  if (rErr) {
    throw new Error(`REQUEUE_RPC_FAILED:${rErr.message}`);
  }
  console.log(JSON.stringify({ mode: "apply", targetProjectRef: opts.projectRef, result: requeued }, null, 2));
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("demo-cleanup.mjs")) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
