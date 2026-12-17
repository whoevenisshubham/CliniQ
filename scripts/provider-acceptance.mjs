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

export function isAllowlistedPreviewOrigin(rawOrigin) {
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

export function evaluateProviderPreflight(env, rootDir = process.cwd()) {
  const origin = env.APP_ORIGIN || env.NEXT_PUBLIC_APP_URL || "";
  const googleEnabled =
    env.GOOGLE_AUTH_ENABLED === "true" || env.NEXT_PUBLIC_GOOGLE_AUTH_ENABLED === "true";
  const speechEnabled = env.SPEECH_ENABLED !== "false";
  const aiEnabled = env.AI_ENABLED !== "false";
  const ocrEnabled = env.OCR_ENABLED !== "false";

  const supabaseOk = Boolean(
    env.NEXT_PUBLIC_SUPABASE_URL &&
      env.NEXT_PUBLIC_SUPABASE_ANON_KEY &&
      env.SUPABASE_SERVICE_ROLE_KEY
  );
  const demoSecretOk =
    env.NODE_ENV !== "production" || (env.DEMO_SESSION_SECRET ?? "").trim().length >= 32;
  const cronSecretOk = (env.CRON_SECRET ?? "").trim().length >= 16;

  const speechModel = (env.AI_SPEECH_MODEL ?? "nova-3").trim();
  const textModel = (env.AI_TEXT_MODEL ?? "openai/gpt-oss-20b").trim();
  const ocrModel = (env.OCR_VISION_MODEL ?? "meta-llama/llama-4-scout-17b-16e-instruct").trim();

  const statuses = {
    supabase: supabaseOk ? "CONFIGURED" : "MISSING",
    appOrigin: origin
      ? isAllowlistedPreviewOrigin(origin)
        ? "CONFIGURED"
        : "INVALID"
      : "MISSING",
    demoSessionSecret: demoSecretOk ? "CONFIGURED" : "MISSING",
    cronSecret: cronSecretOk ? "CONFIGURED" : "MISSING",
    deepgram: !speechEnabled
      ? "DISABLED"
      : env.DEEPGRAM_API_KEY && speechModel
        ? "CONFIGURED"
        : "MISSING",
    groqText: !aiEnabled
      ? "DISABLED"
      : env.GROQ_API_KEY && textModel
        ? "CONFIGURED"
        : "MISSING",
    groqOcr: !ocrEnabled
      ? "DISABLED"
      : env.GROQ_API_KEY && ocrModel
        ? "CONFIGURED"
        : "MISSING",
    googleOAuth: !googleEnabled
      ? "DISABLED"
      : env.GOOGLE_AUTH_ENABLED === "true" &&
          env.NEXT_PUBLIC_GOOGLE_AUTH_ENABLED === "true" &&
          origin
        ? "CONFIGURED"
        : "INVALID",
    syntheticFixtures: existsSync(path.join(rootDir, "tests/fixtures/legacy-policies.sql"))
      ? "CONFIGURED"
      : "MISSING",
  };

  const hasFailure = Object.values(statuses).some((s) => s === "MISSING" || s === "INVALID");
  return { statuses, hasFailure, origin, models: { speechModel, textModel, ocrModel } };
}

export function validateLiveProviderFlags(env, preflight) {
  if (env.ENABLE_LIVE_PROVIDER_ACCEPTANCE !== "true") {
    return {
      ok: false,
      code: "MISSING_LIVE_FLAG",
      message: "Refusing --live run without ENABLE_LIVE_PROVIDER_ACCEPTANCE=true.",
    };
  }
  if (env.CONFIRM_LIVE_PROVIDER_SPEND !== "true") {
    return {
      ok: false,
      code: "MISSING_SPEND_CONFIRMATION",
      message: "Refusing --live run without CONFIRM_LIVE_PROVIDER_SPEND=true.",
    };
  }
  if (!isAllowlistedPreviewOrigin(preflight.origin)) {
    return {
      ok: false,
      code: "NON_ALLOWLISTED_ORIGIN",
      message: "Refusing --live run against non-allowlisted origin.",
    };
  }
  if (preflight.hasFailure) {
    return {
      ok: false,
      code: "PREFLIGHT_FAILED",
      message: "Refusing --live run while provider configuration has MISSING/INVALID entries.",
    };
  }
  return { ok: true };
}

async function runBoundedLiveProbes(env, preflight) {
  const results = {
    deepgram: { status: preflight.statuses.deepgram === "DISABLED" ? "SKIPPED_DISABLED" : "NOT_RUN" },
    groqText: { status: preflight.statuses.groqText === "DISABLED" ? "SKIPPED_DISABLED" : "NOT_RUN" },
    groqOcr: { status: preflight.statuses.groqOcr === "DISABLED" ? "SKIPPED_DISABLED" : "NOT_RUN" },
    googleOAuth: {
      status:
        preflight.statuses.googleOAuth === "DISABLED"
          ? "SKIPPED_DISABLED"
          : "REQUIRES_INTERACTIVE_BROWSER_OAUTH",
    },
  };

  if (preflight.statuses.deepgram === "CONFIGURED") {
    const res = await fetch("https://api.deepgram.com/v1/projects", {
      headers: { Authorization: `Token ${env.DEEPGRAM_API_KEY}` },
    });
    results.deepgram = { status: res.ok ? "PASS" : "FAIL", httpStatus: res.status };
  }

  if (preflight.statuses.groqText === "CONFIGURED") {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.GROQ_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: preflight.models.textModel,
        max_tokens: 8,
        temperature: 0,
        messages: [{ role: "user", content: "Synthetic non-PHI probe. Reply with OK." }],
      }),
    });
    results.groqText = { status: res.ok ? "PASS" : "FAIL", httpStatus: res.status };
  }

  if (preflight.statuses.groqOcr === "CONFIGURED") {
    const res = await fetch(
      `https://api.groq.com/openai/v1/models/${encodeURIComponent(preflight.models.ocrModel)}`,
      { headers: { Authorization: `Bearer ${env.GROQ_API_KEY}` } }
    );
    results.groqOcr = { status: res.ok ? "PASS" : "FAIL", httpStatus: res.status };
  }

  const anyFailed = Object.values(results).some((r) => r.status === "FAIL");
  return { mode: "live-executed", origin: preflight.origin, results, anyFailed };
}

async function main() {
  loadEnvLocal();
  const isChecklist = process.argv.includes("--checklist");
  const isLive = process.argv.includes("--live");
  const preflight = evaluateProviderPreflight(process.env);

  if (isChecklist) {
    console.log(
      JSON.stringify(
        {
          mode: "checklist",
          externalProviderCalls: 0,
          origin: preflight.origin,
          statuses: preflight.statuses,
          liveAcceptanceStatus: {
            deepgramLiveStt: "NOT_RUN",
            groqClinicalExtraction: "NOT_RUN",
            groqHandwritingOcr: "NOT_RUN",
            googleOAuthRoundTrip: "NOT_RUN",
          },
          note: "Operator checklist only. Use --live with ENABLE_LIVE_PROVIDER_ACCEPTANCE=true and CONFIRM_LIVE_PROVIDER_SPEND=true for bounded live probes, plus interactive browser login for Google OAuth.",
        },
        null,
        2
      )
    );
    return;
  }

  if (!isLive) {
    console.log(
      JSON.stringify(
        {
          mode: "dry-run",
          externalProviderCalls: 0,
          note: "Configuration preflight only; does not prove live provider connectivity.",
          ...preflight,
        },
        null,
        2
      )
    );
    if (preflight.hasFailure) {
      process.exit(1);
    }
    return;
  }

  const guard = validateLiveProviderFlags(process.env, preflight);
  if (!guard.ok) {
    console.error(guard.message);
    process.exit(1);
  }

  const liveResult = await runBoundedLiveProbes(process.env, preflight);
  console.log(JSON.stringify(liveResult, null, 2));
  if (liveResult.anyFailed) {
    process.exit(1);
  }
}

if (
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith("provider-acceptance.mjs")
) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
