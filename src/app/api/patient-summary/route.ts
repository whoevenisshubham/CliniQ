import Groq from "groq-sdk";
import { z } from "zod";
import { errorResponse, HttpError, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";
import { parseZod, requireAuthContext, requireRole, resolveAuthorizedConsultation, UUID_REGEX } from "@/lib/server/scope";

const SummaryReqSchema = z.object({
  emr: z.record(z.string(), z.unknown()),
  patientName: z.string().trim().max(120).optional(),
  language: z.enum(["en", "hi", "hinglish"]).default("en"),
  consultationId: z.string().optional(),
});

const SummaryOutSchema = z.object({
  headline: z.string(),
  bullets: z.array(z.string()).default([]),
  medication_instructions: z.array(z.string()).default([]),
  follow_up: z.string().default(""),
  red_flags: z.array(z.string()).default([]),
});

const EN_SYSTEM_PROMPT = `You are a compassionate patient educator for an Indian healthcare app.
Translate the clinician's structured EMR JSON into simple, reassuring, factual language.
Output valid JSON only:
{
  "headline": "string",
  "bullets": ["string", "string", "string"],
  "medication_instructions": ["string"],
  "follow_up": "string",
  "red_flags": ["string"]
}`;

const HI_SYSTEM_PROMPT = `Aap ek bharosemand patient educator hain jo doctor ki medical report ko simple Hindi/Hinglish mein samjhate hain.
Sirf valid JSON likhein:
{
  "headline": "string",
  "bullets": ["string", "string", "string"],
  "medication_instructions": ["string"],
  "follow_up": "string",
  "red_flags": ["string"]
}`;

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["doctor", "patient"]);

    const input = parseZod(SummaryReqSchema, await readJson(request, 32768));

    let validConsultationId: string | null = null;
    if (input.consultationId && UUID_REGEX.test(input.consultationId)) {
      await resolveAuthorizedConsultation(
        admin,
        principal,
        input.consultationId,
        principal.role === "doctor" ? "doctor_write" : "read"
      );
      validConsultationId = input.consultationId;
    }

    if (!process.env.GROQ_API_KEY) {
      throw new HttpError(503, "AI_UNCONFIGURED", "GROQ_API_KEY is not configured.");
    }

    const emr = input.emr;
    const emrDigest = {
      chief_complaint: emr.chief_complaint ?? "",
      symptoms: emr.symptoms ?? [],
      diagnosis: emr.diagnosis ?? [],
      icd_codes: Array.isArray(emr.icd_codes)
        ? emr.icd_codes.map((c: { description?: string }) => c?.description).filter(Boolean)
        : [],
      medications: Array.isArray(emr.medications)
        ? emr.medications.map((m: { name?: string; dose?: string; dosage?: string; frequency?: string; duration?: string }) => ({
            name: m.name ?? "",
            dosage: m.dose ?? m.dosage ?? "",
            frequency: m.frequency ?? "",
            duration: m.duration ?? "",
          }))
        : [],
      lab_tests_ordered: emr.lab_tests_ordered ?? [],
      vitals: emr.vitals ?? {},
    };

    const groq = new Groq({ apiKey: process.env.GROQ_API_KEY, maxRetries: 0, timeout: 25000 });
    const response = await groq.chat.completions.create({
      model: process.env.AI_TEXT_MODEL || "llama-3.3-70b-versatile",
      temperature: 0.3,
      max_completion_tokens: 1024,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: input.language === "en" ? EN_SYSTEM_PROMPT : HI_SYSTEM_PROMPT },
        {
          role: "user",
          content: `Patient name: ${input.patientName ?? "Patient"}\nLanguage: ${input.language}\n\nMedical record:\n${JSON.stringify(
            emrDigest,
            null,
            2
          )}`,
        },
      ],
    });

    const raw = response.choices[0]?.message?.content ?? "{}";
    const parsed = SummaryOutSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      throw new HttpError(502, "INVALID_AI_OUTPUT", "Generated summary had invalid structure.");
    }

    const generatedAt = new Date().toISOString();
    if (validConsultationId && principal.role === "doctor") {
      await admin
        .from("clinical_drafts")
        .update({
          vernacular_summary: { ...parsed.data, language: input.language, generated_at: generatedAt },
          updated_at: generatedAt,
        })
        .eq("consultation_id", validConsultationId);
    }

    return privateJson({ summary: parsed.data, language: input.language, generated_at: generatedAt });
  } catch (error) {
    return errorResponse(error);
  }
}
