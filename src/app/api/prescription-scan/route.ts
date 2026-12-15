import Groq from "groq-sdk";
import { z } from "zod";
import { errorResponse, HttpError, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";
import { parseZod, requireAuthContext, requireRole } from "@/lib/server/scope";

const ScanRequestSchema = z
  .object({
    image_base64: z.string().min(10).max(5_000_000).optional(),
    image_url: z
      .string()
      .url()
      .refine((u) => u.startsWith("https://"), "Only HTTPS image URLs are allowed.")
      .optional(),
  })
  .refine((v) => Boolean(v.image_base64 || v.image_url), "Either image_base64 or image_url is required.");

const ScanResultSchema = z.object({
  doctor_name: z.string().nullable().default(null),
  clinic_name: z.string().nullable().default(null),
  date: z.string().nullable().default(null),
  patient_name: z.string().nullable().default(null),
  medications: z
    .array(
      z.object({
        name: z.string(),
        dose: z.string().nullable().default(null),
        frequency: z.string().nullable().default(null),
        duration: z.string().nullable().default(null),
        route: z.string().nullable().default(null),
        notes: z.string().nullable().default(null),
      })
    )
    .default([]),
  diagnosis: z.array(z.string()).default([]),
  notes: z.string().nullable().default(null),
  confidence: z.enum(["high", "medium", "low"]).default("low"),
});

const PRESCRIPTION_EXTRACTION_PROMPT = `You are a medical prescription OCR and extraction engine for an Indian healthcare platform.
Extract visible medication details and metadata from this prescription image. Never guess unclear handwriting—write null or "[unclear]".
Return ONLY valid JSON:
{
  "doctor_name": "string | null",
  "clinic_name": "string | null",
  "date": "string | null",
  "patient_name": "string | null",
  "medications": [{ "name": "string", "dose": "string | null", "frequency": "string | null", "duration": "string | null", "route": "string | null", "notes": "string | null" }],
  "diagnosis": ["string"],
  "notes": "string | null",
  "confidence": "high | medium | low"
}`;

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { principal } = await requireAuthContext();
    requireRole(principal, ["patient", "doctor"]);

    const input = parseZod(ScanRequestSchema, await readJson(request, 6_000_000));
    if (!process.env.GROQ_API_KEY) {
      throw new HttpError(503, "OCR_UNCONFIGURED", "GROQ_API_KEY is not configured for vision prescription scanning.");
    }

    const configuredModel = process.env.OCR_VISION_MODEL;
    const models = [
      ...new Set([configuredModel, "meta-llama/llama-4-scout-17b-16e-instruct", "meta-llama/llama-4-maverick-17b-128e-instruct"].filter((m): m is string => Boolean(m))),
    ];

    const imageContent = input.image_base64
      ? { type: "image_url" as const, image_url: { url: `data:image/jpeg;base64,${input.image_base64}` } }
      : { type: "image_url" as const, image_url: { url: input.image_url! } };

    const groq = new Groq({ apiKey: process.env.GROQ_API_KEY, maxRetries: 0, timeout: 45000 });
    let response;
    let usedModel = "";

    for (const model of models) {
      try {
        response = await groq.chat.completions.create({
          model,
          temperature: 0.1,
          max_completion_tokens: 2048,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "user",
              content: [{ type: "text", text: PRESCRIPTION_EXTRACTION_PROMPT }, imageContent],
            },
          ],
        });
        usedModel = model;
        break;
      } catch (err) {
        console.warn(`[prescription-scan] Vision model ${model} unavailable:`, err instanceof Error ? err.message : err);
      }
    }

    if (!response) {
      throw new HttpError(
        503,
        "OCR_MODEL_UNAVAILABLE",
        "Prescription vision OCR is unavailable on the current Groq API key/org. Enable a multimodal vision model (such as OCR_VISION_MODEL) or use Document Upload under Records."
      );
    }

    const rawContent = response.choices[0]?.message?.content ?? "{}";
    const jsonMatch = rawContent.match(/```(?:json)?\s*([\s\S]*?)```/) || [null, rawContent];
    const parsedJson = JSON.parse(jsonMatch[1]?.trim() ?? rawContent);
    const validated = ScanResultSchema.safeParse(parsedJson);
    if (!validated.success) {
      return privateJson({
        error: "Could not parse extraction result",
        medications: [],
        confidence: "low",
        requires_review: true,
      });
    }

    return privateJson({
      ...validated.data,
      extracted_at: new Date().toISOString(),
      source: "prescription_scan",
      model: usedModel,
      requires_review: true,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
