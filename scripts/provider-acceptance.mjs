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

loadEnvLocal();

const isLive = process.argv.includes("--live");
const origin = process.env.APP_ORIGIN || process.env.NEXT_PUBLIC_APP_URL || "";

const checks = {
  supabaseUrlConfigured: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL),
  supabaseAnonConfigured: Boolean(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
  supabaseServiceConfigured: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
  appOriginConfigured: Boolean(origin),
  demoSecretConfigured: (process.env.DEMO_SESSION_SECRET ?? "").length >= 32,
  deepgramConfigured: Boolean(process.env.DEEPGRAM_API_KEY),
  groqConfigured: Boolean(process.env.GROQ_API_KEY),
  googleOAuthFlag: process.env.GOOGLE_AUTH_ENABLED === "true" && process.env.NEXT_PUBLIC_GOOGLE_AUTH_ENABLED === "true",
  aiSpeechModel: process.env.AI_SPEECH_MODEL || "nova-3",
  aiTextModel: process.env.AI_TEXT_MODEL || "openai/gpt-oss-20b",
  ocrVisionModel: process.env.OCR_VISION_MODEL || "meta-llama/llama-4-scout-17b-16e-instruct",
  syntheticFixturePresent: existsSync(path.join(process.cwd(), "tests/fixtures/synthetic-hindi-english.pdf")),
};

if (!isLive) {
  console.log(JSON.stringify({
    mode: "dry-run",
    externalProviderCalls: 0,
    checks,
  }, null, 2));
  process.exit(0);
}

if (process.env.ENABLE_LIVE_PROVIDER_ACCEPTANCE !== "true") {
  console.error("Refusing --live run without ENABLE_LIVE_PROVIDER_ACCEPTANCE=true.");
  process.exit(1);
}

const allowedPreview = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin) || /vercel\.app$/i.test(origin);
if (!allowedPreview) {
  console.error("Refusing --live run against non-preview origin.");
  process.exit(1);
}

const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), 10_000);
try {
  const buildRes = await fetch(`${origin.replace(/\/$/, "")}/api/build`, { signal: controller.signal });
  console.log(JSON.stringify({
    mode: "live",
    origin,
    buildStatus: buildRes.status,
    checks,
  }, null, 2));
} finally {
  clearTimeout(timer);
}
