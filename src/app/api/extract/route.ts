import Groq from "groq-sdk";
import { z } from "zod";
import { buildEpidemiologyContext } from "@/lib/epidemiology";
import { EXTRACTION_SYSTEM_PROMPT } from "@/lib/server/ai/prompts";
import { errorResponse, HttpError, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";
import { parseZod, requireAuthContext, requireRole, resolveAuthorizedConsultation, UUID_REGEX } from "@/lib/server/scope";

const ExtractRequestSchema = z.object({
  transcript: z.string().trim().min(20).max(100_000),
  consultationId: z.string().optional(),
  existingEMR: z.record(z.string(), z.unknown()).optional(),
  location: z.string().trim().max(60).optional(),
});

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["doctor"]);

    const input = parseZod(ExtractRequestSchema, await readJson(request, 131_072));
    if (input.consultationId && UUID_REGEX.test(input.consultationId)) {
      await resolveAuthorizedConsultation(admin, principal, input.consultationId, "doctor_write");
    }

    if (!process.env.GROQ_API_KEY) {
      throw new HttpError(503, "AI_UNCONFIGURED", "GROQ_API_KEY is not configured. Continue with manual clinical entry.");
    }

    const groq = new Groq({ apiKey: process.env.GROQ_API_KEY, maxRetries: 0, timeout: 30000 });
    const epiCtx = buildEpidemiologyContext(input.location ?? "pune");
    const model = process.env.AI_TEXT_MODEL || "llama-3.3-70b-versatile";

    const differentialsPrompt = `You are a clinical differential diagnosis engine for Indian healthcare.
Based on the patient's symptoms and transcript, generate a ranked differential diagnosis list.

${epiCtx.llmContextBlock}

INSTRUCTIONS:
- Return a JSON object with key "differentials" containing an array
- Max 5 differentials, ranked by probability (highest first)
- Each entry: {"condition": string, "probability": number 0-100, "reasoning": string, "suggested_tests": [string], "icd_code": string|null}
- The "reasoning" field MUST explain if seasonal weighting was applied`;

    const [extractionResponse, differentialsResponse] = await Promise.all([
      groq.chat.completions.create({
        model,
        temperature: 0.1,
        max_completion_tokens: 2500,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: EXTRACTION_SYSTEM_PROMPT },
          {
            role: "user",
            content: `Extract medical data from this consultation transcript:\n\n---\n${input.transcript}\n---\n\n${
              input.existingEMR ? `Existing EMR context: ${JSON.stringify(input.existingEMR)}` : ""
            }`,
          },
        ],
      }),
      groq.chat.completions.create({
        model,
        temperature: 0.2,
        max_completion_tokens: 1500,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: differentialsPrompt },
          { role: "user", content: `Consultation transcript:\n${input.transcript}` },
        ],
      }),
    ]);

    let emr: Record<string, unknown> = {};
    try {
      emr = JSON.parse(extractionResponse.choices[0]?.message?.content ?? "{}") as Record<string, unknown>;
    } catch {
      throw new HttpError(502, "INVALID_AI_OUTPUT", "AI returned malformed extraction JSON.");
    }

    let differentials: unknown[] = [];
    try {
      const diffRaw = JSON.parse(differentialsResponse.choices[0]?.message?.content ?? "{}");
      differentials = Array.isArray(diffRaw)
        ? diffRaw
        : Array.isArray(diffRaw.differentials)
          ? diffRaw.differentials
          : [];
    } catch {
      differentials = [];
    }

    return privateJson({
      emr,
      differentials,
      consultationId: input.consultationId ?? null,
      epidemiology: {
        season: epiCtx.seasonLabel,
        location: epiCtx.location,
        alert_note: epiCtx.alertNote,
      },
      extracted_at: new Date().toISOString(),
      requires_review: true,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
