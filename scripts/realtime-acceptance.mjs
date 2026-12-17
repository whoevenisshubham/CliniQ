import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

const ALLOWED_PREVIEW_REF = "vjlbulywfkixfdsibqgc";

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
const isLive = process.argv.includes("--live");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const refMatch = url.match(/^https:\/\/([a-z0-9-]+)\.supabase\.co$/i);
const ref = refMatch ? refMatch[1] : null;

if (!isLive) {
  console.log(JSON.stringify({
    mode: "dry-run",
    allowlistedPreviewRef: ALLOWED_PREVIEW_REF,
    configuredRef: ref,
    matchesAllowlist: ref === ALLOWED_PREVIEW_REF,
    externalRealtimeCalls: 0,
  }, null, 2));
  process.exit(0);
}

if (process.env.ENABLE_REMOTE_REALTIME_ACCEPTANCE !== "true") {
  console.error("Refusing --live Realtime acceptance without ENABLE_REMOTE_REALTIME_ACCEPTANCE=true.");
  process.exit(1);
}
if (ref !== ALLOWED_PREVIEW_REF) {
  console.error(`Refusing --live Realtime acceptance against non-preview ref: ${ref ?? "unknown"}`);
  process.exit(1);
}

console.log(JSON.stringify({
  mode: "live-ready",
  targetRef: ref,
  status: "NOT_RUN",
  note: "Run manually with two synthetic sessions after applying 202612170001..0002 and disabling public Realtime channels.",
}, null, 2));
