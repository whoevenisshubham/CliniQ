import { createClient } from "@supabase/supabase-js";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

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

loadEnvLocal();

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const requeueIdx = args.findIndex((a) => a.startsWith("--ids="));
const explicitIds = requeueIdx >= 0 ? args[requeueIdx].slice(6).split(",").map((s) => s.trim()).filter(Boolean) : [];

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}

const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const { data: failedRows, error: qErr } = await admin
  .from("demo_storage_cleanup_queue")
  .select("id,session_id,workspace_id,bucket_id,status,attempts,error_code,created_at")
  .eq("status", "failed")
  .order("created_at", { ascending: true })
  .limit(50);

if (qErr) {
  console.error("Failed to query demo_storage_cleanup_queue.");
  process.exit(1);
}

if (!apply) {
  console.log(JSON.stringify({
    mode: "dry-run",
    failedItems: (failedRows ?? []).length,
    items: (failedRows ?? []).map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      workspaceId: r.workspace_id,
      attempts: r.attempts,
      errorCode: r.error_code,
    })),
  }, null, 2));
  process.exit(0);
}

const validIds = explicitIds.filter((id) => UUID_RE.test(id));
if (validIds.length === 0) {
  console.error("Operator --apply requires explicit --ids=<uuid1>,<uuid2>.");
  process.exit(1);
}

const { data: requeued, error: rErr } = await admin.rpc("requeue_failed_demo_storage_cleanup", {
  p_item_ids: validIds,
  p_operator_note: "operator_cli_retry",
});

if (rErr) {
  console.error("Requeue RPC failed:", rErr.message);
  process.exit(1);
}

console.log(JSON.stringify({ mode: "apply", result: requeued }, null, 2));
