import "server-only";
import Groq from "groq-sdk";

export const DEFAULT_GROQ_TEXT_MODEL = "openai/gpt-oss-20b";

export function getGroqCandidateModels(preferred?: string): string[] {
  return [
    ...new Set(
      [
        preferred,
        process.env.AI_TEXT_MODEL,
        DEFAULT_GROQ_TEXT_MODEL,
        "qwen/qwen3.8-27b",
        "openai/gpt-oss-120b",
      ].filter((m): m is string => typeof m === "string" && m.trim().length > 0)
    ),
  ];
}

export function modelSpecificOptions(model: string): Record<string, unknown> {
  if (model === "openai/gpt-oss-20b") {
    return { reasoning_effort: "low", include_reasoning: false };
  }
  return {};
}

export interface GroqChatRequest {
  apiKey?: string;
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  json?: boolean;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  preferredModel?: string;
}

export interface GroqChatResult {
  content: string;
  model: string;
  usage?: { input: number; output: number };
}

/**
 * Runs a Groq chat completion across configured candidate models so org-specific
 * model availability differences degrade smoothly without failing requests.
 */
export async function runGroqChatCompletion(req: GroqChatRequest): Promise<GroqChatResult | null> {
  const apiKey = (req.apiKey ?? process.env.GROQ_API_KEY)?.trim();
  if (!apiKey || process.env.AI_FORCE_DISABLED === "true") {
    return null;
  }

  const client = new Groq({
    apiKey,
    maxRetries: 0,
    timeout: req.timeoutMs ?? 25000,
  });

  const candidates = getGroqCandidateModels(req.preferredModel);
  let lastError: unknown = null;

  for (const model of candidates) {
    try {
      const completion = await client.chat.completions.create({
        model,
        messages: req.messages,
        ...(req.json ? { response_format: { type: "json_object" as const } } : {}),
        ...modelSpecificOptions(model),
        temperature: req.temperature ?? 0.2,
        max_completion_tokens: req.maxTokens ?? 1024,
      });

      const content = completion.choices[0]?.message?.content?.trim();
      if (content) {
        return {
          content,
          model,
          usage: completion.usage
            ? {
                input: completion.usage.prompt_tokens,
                output: completion.usage.completion_tokens,
              }
            : undefined,
        };
      }
    } catch (err) {
      lastError = err;
    }
  }

  if (lastError) {
    console.warn("[groq-chat] All candidate models failed:", lastError instanceof Error ? lastError.message : lastError);
  }
  return null;
}
