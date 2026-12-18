import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export const LIVE_PREVIEW_REF = "vjlbulywfkixfdsibqgc";
export const LIVE_PREVIEW_ORIGIN = "https://cliniqplus.vercel.app";
const DEFAULT_FETCH_TIMEOUT_MS = 8_000;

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

export function extractSupabaseProjectRef(supabaseUrl) {
  if (!supabaseUrl || typeof supabaseUrl !== "string") return null;
  try {
    const parsed = new URL(supabaseUrl.trim());
    if (parsed.protocol !== "https:") return null;
    const match = parsed.hostname.match(/^([a-z0-9-]+)\.supabase\.co$/i);
    return match ? match[1] : null;
  } catch {
    return null;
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

/** Strict origin validation reserved for `--live` provider acceptance against the documented Vercel preview. */
export function isExactLivePreviewOrigin(rawOrigin) {
  if (!rawOrigin || typeof rawOrigin !== "string") return false;
  try {
    const u = new URL(rawOrigin.trim());
    return u.protocol === "https:" && u.origin === LIVE_PREVIEW_ORIGIN;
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

  const categories = {
    providerConnectivity: {
      ready: ![statuses.deepgram, statuses.groqText, statuses.groqOcr].some(
        (s) => s === "MISSING" || s === "INVALID"
      ),
      statuses: {
        deepgram: statuses.deepgram,
        groqText: statuses.groqText,
        groqOcr: statuses.groqOcr,
      },
    },
    targetAndOrigin: {
      ready: statuses.supabase === "CONFIGURED" && statuses.appOrigin === "CONFIGURED",
      statuses: {
        supabase: statuses.supabase,
        appOrigin: statuses.appOrigin,
      },
    },
    demoSession: {
      ready: statuses.demoSessionSecret === "CONFIGURED",
      statuses: { demoSessionSecret: statuses.demoSessionSecret },
    },
    scheduledCleanup: {
      ready: statuses.cronSecret === "CONFIGURED",
      blocker: statuses.cronSecret === "CONFIGURED" ? null : "CRON_SECRET_MISSING",
      statuses: { cronSecret: statuses.cronSecret },
    },
    googleOAuth: {
      ready: statuses.googleOAuth === "CONFIGURED" || statuses.googleOAuth === "DISABLED",
      status: statuses.googleOAuth,
    },
    syntheticFixtures: {
      ready: statuses.syntheticFixtures === "CONFIGURED",
      status: statuses.syntheticFixtures,
    },
  };

  // Decouple scheduled-cleanup (CRON_SECRET) from provider connectivity readiness so missing CRON_SECRET
  // surfaces clearly as a scheduling blocker without marking provider credentials failed.
  const hasFailure =
    !categories.providerConnectivity.ready ||
    !categories.targetAndOrigin.ready ||
    !categories.demoSession.ready ||
    !categories.googleOAuth.ready ||
    !categories.syntheticFixtures.ready;
  const hasSchedulingBlocker = !categories.scheduledCleanup.ready;

  return {
    statuses,
    categories,
    hasFailure,
    hasSchedulingBlocker,
    origin,
    models: { speechModel, textModel, ocrModel },
  };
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
  const ref = extractSupabaseProjectRef(env.NEXT_PUBLIC_SUPABASE_URL);
  if (ref !== LIVE_PREVIEW_REF) {
    return {
      ok: false,
      code: "NON_LIVE_PREVIEW_PROJECT_REF",
      message: `Refusing --live run: NEXT_PUBLIC_SUPABASE_URL must target preview ref ${LIVE_PREVIEW_REF}.`,
    };
  }
  if (!isExactLivePreviewOrigin(preflight.origin)) {
    return {
      ok: false,
      code: "NON_LIVE_PREVIEW_ORIGIN",
      message: `Refusing --live run: APP_ORIGIN/NEXT_PUBLIC_APP_URL must equal ${LIVE_PREVIEW_ORIGIN}.`,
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

function classifyHttpError(httpStatus) {
  if (httpStatus === 401 || httpStatus === 403) return "AUTH_ERROR";
  if (httpStatus === 404) return "MODEL_UNAVAILABLE";
  if (httpStatus === 429) return "RATE_LIMIT";
  if (httpStatus >= 500) return "PROVIDER_ERROR";
  return "FAIL";
}

function sanitizeErrorMessage(err) {
  const msg = err instanceof Error ? err.message : String(err ?? "unknown error");
  return msg
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/Token\s+[A-Za-z0-9._-]+/gi, "Token [REDACTED]")
    .replace(/gsk_[A-Za-z0-9_-]+/g, "[REDACTED_GROQ_KEY]")
    .slice(0, 200);
}

async function boundedProbeFetch(fetcher, url, init, timeoutMs = DEFAULT_FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetcher(url, { ...init, signal: controller.signal });
    if (res.ok) {
      return { status: "PASS", category: "OK", httpStatus: res.status };
    }
    return {
      status: "FAIL",
      category: classifyHttpError(res.status),
      httpStatus: res.status,
      sanitizedError: `HTTP ${res.status}`,
    };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      return {
        status: "INCONCLUSIVE",
        category: "TIMEOUT",
        httpStatus: null,
        sanitizedError: `Request timed out after ${timeoutMs}ms`,
      };
    }
    return {
      status: "INCONCLUSIVE",
      category: "NETWORK_ERROR",
      httpStatus: null,
      sanitizedError: sanitizeErrorMessage(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function runBoundedLiveProbes(env, preflight, deps = {}) {
  const fetcher = deps.fetcher ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;

  const probes = {
    deepgram_api_credentials: {
      tested: "API credential authentication & project list reachability",
      notTested: "Live WebSocket audio streaming, Hinglish transcription, interim/final segments",
      externalRequestSent: false,
      incursSpend: false,
      status: preflight.statuses.deepgram === "DISABLED" ? "SKIPPED_DISABLED" : "NOT_RUN",
    },
    groq_text_completion: {
      tested: "Minimal text completion reachability & model execution (max_tokens=8)",
      notTested: "Clinical JSON delta extraction, Rx merging, ICD-10 grounding",
      externalRequestSent: false,
      incursSpend: false,
      status: preflight.statuses.groqText === "DISABLED" ? "SKIPPED_DISABLED" : "NOT_RUN",
    },
    groq_ocr_model_discovery: {
      tested: "Multimodal vision model metadata lookup",
      notTested: "Image/PDF raster OCR inference, handwriting extraction accuracy",
      externalRequestSent: false,
      incursSpend: false,
      status: preflight.statuses.groqOcr === "DISABLED" ? "SKIPPED_DISABLED" : "NOT_RUN",
    },
    deepgram_stt_e2e: {
      tested: "None — audio fixture STT acceptance not executed in credential probe",
      notTested: "Live & prerecorded Deepgram clinical STT",
      externalRequestSent: false,
      incursSpend: false,
      status: "NOT_RUN",
    },
    groq_clinical_extraction_e2e: {
      tested: "None — structured clinical pipeline acceptance not executed in ping probe",
      notTested: "3-agent Scribe/Safety/Translator clinical extraction",
      externalRequestSent: false,
      incursSpend: false,
      status: "NOT_RUN",
    },
    groq_ocr_inference_e2e: {
      tested: "None — image OCR inference requires separate fixture verification",
      notTested: "Handwritten Rx & scanned lab report extraction",
      externalRequestSent: false,
      incursSpend: false,
      status: "NOT_RUN",
    },
    google_oauth_roundtrip: {
      tested: "None — requires interactive browser consent redirect and callback",
      notTested: "External Google sign-in round-trip",
      externalRequestSent: false,
      incursSpend: false,
      status: "NOT_RUN",
    },
  };

  if (preflight.statuses.deepgram === "CONFIGURED") {
    const out = await boundedProbeFetch(
      fetcher,
      "https://api.deepgram.com/v1/projects",
      { headers: { Authorization: `Token ${env.DEEPGRAM_API_KEY}` } },
      timeoutMs
    );
    probes.deepgram_api_credentials = {
      ...probes.deepgram_api_credentials,
      externalRequestSent: true,
      ...out,
    };
  }

  if (preflight.statuses.groqText === "CONFIGURED") {
    const out = await boundedProbeFetch(
      fetcher,
      "https://api.groq.com/openai/v1/chat/completions",
      {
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
      },
      timeoutMs
    );
    probes.groq_text_completion = {
      ...probes.groq_text_completion,
      externalRequestSent: true,
      incursSpend: true,
      ...out,
    };
  }

  if (preflight.statuses.groqOcr === "CONFIGURED") {
    const out = await boundedProbeFetch(
      fetcher,
      `https://api.groq.com/openai/v1/models/${encodeURIComponent(preflight.models.ocrModel)}`,
      { headers: { Authorization: `Bearer ${env.GROQ_API_KEY}` } },
      timeoutMs
    );
    probes.groq_ocr_model_discovery = {
      ...probes.groq_ocr_model_discovery,
      externalRequestSent: true,
      ...out,
    };
  }

  const anyFailed = Object.values(probes).some(
    (p) => p.status === "FAIL" || p.status === "INCONCLUSIVE"
  );
  return {
    mode: "live-connectivity-probes",
    previewOrigin: LIVE_PREVIEW_ORIGIN,
    previewProjectRef: LIVE_PREVIEW_REF,
    note: "Bounded connectivity/model-metadata probes only; end-to-end STT, clinical extraction, OCR inference, and Google OAuth remain NOT_RUN.",
    probes,
    anyFailed,
  };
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
          targetPreviewRef: extractSupabaseProjectRef(process.env.NEXT_PUBLIC_SUPABASE_URL),
          statuses: preflight.statuses,
          categories: preflight.categories,
          hasSchedulingBlocker: preflight.hasSchedulingBlocker,
          capabilities: {
            deepgram_api_credentials: "NOT_RUN",
            groq_text_completion: "NOT_RUN",
            groq_ocr_model_discovery: "NOT_RUN",
            deepgram_stt_e2e: "NOT_RUN",
            groq_clinical_extraction_e2e: "NOT_RUN",
            groq_ocr_inference_e2e: "NOT_RUN",
            google_oauth_roundtrip: "NOT_RUN",
          },
          note: "Operator checklist only (0 external requests). Use --live with ENABLE_LIVE_PROVIDER_ACCEPTANCE=true, CONFIRM_LIVE_PROVIDER_SPEND=true, preview origin https://cliniqplus.vercel.app, and preview ref vjlbulywfkixfdsibqgc.",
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
          targetPreviewRef: extractSupabaseProjectRef(process.env.NEXT_PUBLIC_SUPABASE_URL),
          note: "Configuration preflight only (0 external requests); does not prove live provider connectivity or end-to-end clinical quality.",
          statuses: preflight.statuses,
          categories: preflight.categories,
          models: preflight.models,
          hasFailure: preflight.hasFailure,
          hasSchedulingBlocker: preflight.hasSchedulingBlocker,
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
    console.error(sanitizeErrorMessage(err));
    process.exit(1);
  });
}
