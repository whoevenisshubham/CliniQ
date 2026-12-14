import { Groq } from "groq-sdk";
import { z } from "zod";
import { checkSafetyConsistencies } from "@/lib/safety-guard";
import { errorResponse, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";
import { parseZod, requireAuthContext, requireRole } from "@/lib/server/scope";

export const maxDuration = 10;

const LiveSafetySchema = z.object({
  transcriptChunk: z.string().trim().max(4000),
  patientAllergies: z.array(z.string().trim().min(1).max(120)).max(30).default([]),
  chronicConditions: z.array(z.string().trim().min(1).max(120)).max(30).default([]),
});

const GroqLiveSafetyResponse = z.object({
  alerts: z
    .array(
      z.object({
        drug: z.string(),
        reason: z.string(),
        severity: z.enum(["critical", "high", "medium", "low"]).default("critical"),
      })
    )
    .default([]),
});

const SYSTEM_PROMPT = `You are a clinical safety AI (Liability Shield).
Analyze a live doctor-patient consultation transcript snippet and detect if the clinician proposes prescribing a medication that conflicts with the patient's recorded allergies or chronic conditions.
Return JSON only: { "alerts": [ { "drug": "string", "reason": "string", "severity": "critical"|"high"|"medium"|"low" } ] }.
If no explicit prescribing conflict exists, return { "alerts": [] }.`;

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { principal } = await requireAuthContext();
    requireRole(principal, ["doctor"]);

    const input = parseZod(LiveSafetySchema, await readJson(request, 16384));
    if (input.transcriptChunk.length < 10) {
      return privateJson({ alerts: [], checked_at: new Date().toISOString() });
    }
    if (!input.patientAllergies.length && !input.chronicConditions.length) {
      return privateJson({ alerts: [], checked_at: new Date().toISOString() });
    }

    // Fast deterministic keyword check as baseline/fallback
    const mentionedWords = input.transcriptChunk
      .split(/[^a-zA-Z0-9-]+/)
      .map((w) => w.trim())
      .filter((w) => w.length >= 4);
    const deterministic = checkSafetyConsistencies({
      prescribedMeds: mentionedWords,
      patientAllergies: input.patientAllergies,
      consultationId: "live",
    }).map((a) => ({
      drug: a.drug_a ?? a.title,
      reason: a.description,
      severity: a.severity,
    }));

    if (!process.env.GROQ_API_KEY) {
      return privateJson({ alerts: deterministic, mode: "deterministic", checked_at: new Date().toISOString() });
    }

    try {
      const groq = new Groq({ apiKey: process.env.GROQ_API_KEY, maxRetries: 0, timeout: 8000 });
      const completion = await groq.chat.completions.create({
        model: process.env.AI_TEXT_MODEL || "llama-3.3-70b-versatile",
        temperature: 0,
        max_completion_tokens: 512,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: `Patient History:\n- Allergies: ${input.patientAllergies.join(", ") || "None"}\n- Chronic Conditions: ${input.chronicConditions.join(", ") || "None"}\n\nTranscript Snippet:\n"${input.transcriptChunk}"`,
          },
        ],
      });
      const parsed = GroqLiveSafetyResponse.safeParse(JSON.parse(completion.choices[0]?.message?.content || '{"alerts":[]}'));
      const llmAlerts = parsed.success ? parsed.data.alerts : [];
      const merged = [...deterministic, ...llmAlerts.filter((l) => !deterministic.some((d) => d.drug.toLowerCase() === l.drug.toLowerCase()))];
      return privateJson({ alerts: merged, mode: "groq+deterministic", checked_at: new Date().toISOString() });
    } catch {
      return privateJson({ alerts: deterministic, mode: "deterministic_fallback", checked_at: new Date().toISOString() });
    }
  } catch (error) {
    return errorResponse(error);
  }
}
