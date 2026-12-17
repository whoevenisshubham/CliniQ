import { existsSync, readFileSync } from "node:fs";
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

export function isAllowlistedPreviewOrigin(rawOrigin: string): boolean {
  if (!rawOrigin) return false;
  try {
    const u = new URL(rawOrigin);
    if (u.hostname === "localhost" || u.hostname === "127.0.0.1") {
      return u.protocol === "http:" || u.protocol === "https:";
    }
    if (u.protocol !== "https:") return false;
    return /^cliniq[a-z0-9-]*\.vercel\.app$/i.test(u.hostname);
  } catch {
    return false;
  }
}

export function evaluateProviderPreflight(env: Record<string, string | undefined>, rootDir = process.cwd()) {
  const origin = env.APP_ORIGIN || env.NEXT_PUBLIC_APP_URL || "";
  const googleEnabled = env.GOOGLE_AUTH_ENABLED === "true" || env.NEXT_PUBLIC_GOOGLE_AUTH_ENABLED === "true";
  const speechEnabled = env.SPEECH_ENABLED !== "false";
  const aiEnabled = env.AI_ENABLED !== "false";
  const ocrEnabled = env.OCR_ENABLED !== "false";

  const supabaseOk = Boolean(env.NEXT_PUBLIC_SUPABASE_URL && env.NEXT_PUBLIC_SUPABASE_ANON_KEY && env.SUPABASE_SERVICE_ROLE_KEY);
  const demoSecretOk = env.NODE_ENV !== "production" || (env.DEMO_SESSION_SECRET ?? "").trim().length >= 32;
  const cronSecretOk = (env.CRON_SECRET ?? "").trim().length >= 16;

  const speechModel = (env.AI_SPEECH_MODEL ?? "nova-3").trim();
  const textModel = (env.AI_TEXT_MODEL ?? "openai/gpt-oss-20b").trim();
  const ocrModel = (env.OCR_VISION_MODEL ?? "meta-llama/llama-4-scout-17b-16e-instruct").trim();

  const statuses = {
    supabase: supabaseOk ? "CONFIGURED" : "MISSING",
    appOrigin: origin ? (isAllowlistedPreviewOrigin(origin) ? "CONFIGURED" : "INVALID") : "MISSING",
    demoSessionSecret: demoSecretOk ? "CONFIGURED" : "MISSING",
    cronSecret: cronSecretOk ? "CONFIGURED" : "MISSING",
    deepgram: !speechEnabled ? "DISABLED" : env.DEEPGRAM_API_KEY && speechModel ? "CONFIGURED" : "MISSING",
    groqText: !aiEnabled ? "DISABLED" : env.GROQ_API_KEY && textModel ? "CONFIGURED" : "MISSING",
    groqOcr: !ocrEnabled ? "DISABLED" : env.GROQ_API_KEY && ocrModel ? "CONFIGURED" : "MISSING",
    googleOAuth: !googleEnabled
      ? "DISABLED"
      : env.GOOGLE_AUTH_ENABLED === "true" && env.NEXT_PUBLIC_GOOGLE_AUTH_ENABLED === "true" && origin
        ? "CONFIGURED"
        : "INVALID",
    syntheticFixtures: existsSync(path.join(rootDir, "tests/fixtures/legacy-policies.sql")) ? "CONFIGURED" : "MISSING",
  };

  const hasFailure = Object.values(statuses).some((s) => s === "MISSING" || s === "INVALID");
  return { statuses, hasFailure, origin, models: { speechModel, textModel, ocrModel } };
}

async function main() {
  loadEnvLocal();
  const isLive = process.argv.includes("--live");
  const preflight = evaluateProviderPreflight(process.env);

  if (!isLive) {
    console.log(JSON.stringify({
      mode: "dry-run",
      externalProviderCalls: 0,
      note: "Configuration preflight only; does not prove live provider connectivity.",
      ...preflight,
    }, null, 2));
    if (preflight.hasFailure) {
      process.exit(1);
    }
    return;
  }

  if (process.env.ENABLE_LIVE_PROVIDER_ACCEPTANCE !== "true") {
    console.error("Refusing --live run without ENABLE_LIVE_PROVIDER_ACCEPTANCE=true.");
    process.exit(1);
  }
  if (!isAllowlistedPreviewOrigin(preflight.origin)) {
    console.error("Refusing --live run against non-allowlisted origin.");
    process.exit(1);
  }

  console.log(JSON.stringify({
    mode: "live-gated",
    origin: preflight.origin,
    note: "Live provider calls require interactive operator execution against deployed preview; none executed in CI.",
    statuses: preflight.statuses,
  }, null, 2));
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("provider-acceptance.mjs")) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
