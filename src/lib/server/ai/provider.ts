// Shared Node server/background module; never imported by client components.
import Groq from "groq-sdk";
import type { ProviderReply } from "@/lib/contracts/ai";
import { ProviderFailure } from "./failure";
import { providerResponseFormat, providerInputBound } from "./format";

export const HISTORICAL_TEXT_MODEL = "openai/gpt-oss-20b";

export function classifyProviderFailure(status?: number) {
  if (status === 401 || status === 403) return new ProviderFailure("PROVIDER_AUTHENTICATION", true);
  if (status === 429) return new ProviderFailure("RATE_LIMITED", true);
  return new ProviderFailure("OUTCOME_UNKNOWN", false);
}

export function providerConfiguration() {
  return {
    enabled:
      !!process.env.GROQ_API_KEY &&
      process.env.AI_ENABLED !== "false" &&
      process.env.AI_FORCE_DISABLED !== "true",
    model: process.env.AI_TEXT_MODEL || HISTORICAL_TEXT_MODEL,
    authorizationRef: process.env.LIVE_AI_AUTHORIZATION_REF || "groq-default",
  };
}

export async function executeLive(input: {
  kind?: string;
  messages: {
    role: "system" | "user";
    content: string;
  }[];
  maxOutput: number;
  signal: AbortSignal;
  attemptId: string;
  authorizationRef: string;
  model: string;
}): Promise<ProviderReply> {
  const c = providerConfiguration();
  if (
    !c.enabled ||
    !input.attemptId ||
    (process.env.LIVE_AI_AUTHORIZATION_REF && input.authorizationRef !== c.authorizationRef)
  ) {
    throw new Error("PROVIDER_DISABLED");
  }
  const activeModel = input.model || c.model;
  if (input.signal.aborted) throw new ProviderFailure("OUTCOME_UNKNOWN", false);
  if (!Number.isSafeInteger(input.maxOutput) || input.maxOutput < 1 || input.maxOutput > 4096) {
    throw new Error("PROVIDER_REQUEST_LIMIT");
  }
  if (
    activeModel === "openai/gpt-oss-20b" &&
    (input.maxOutput > 3000 || providerInputBound(input.messages, input.kind, activeModel) + input.maxOutput > 8000)
  ) {
    throw new Error("PROVIDER_REQUEST_LIMIT");
  }
  const client = new Groq({ apiKey: process.env.GROQ_API_KEY, maxRetries: 0, timeout: 45000 });
  let result;
  try {
    result = await client.chat.completions.create(
      {
        model: activeModel,
        messages: input.messages,
        response_format: providerResponseFormat(input.kind, activeModel),
        ...(activeModel === "openai/gpt-oss-20b" ? { reasoning_effort: "low" as const, include_reasoning: false } : {}),
        temperature: 0.1,
        max_completion_tokens: input.maxOutput,
      },
      { signal: input.signal }
    );
  } catch (e) {
    throw classifyProviderFailure(e instanceof Groq.APIError ? e.status : undefined);
  }
  return {
    text: result.choices[0]?.message.content ?? "",
    finishReason: result.choices[0]?.finish_reason ?? "missing",
    usage: result.usage ? { input: result.usage.prompt_tokens, output: result.usage.completion_tokens } : undefined,
  };
}
