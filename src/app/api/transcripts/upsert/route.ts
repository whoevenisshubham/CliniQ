import { randomUUID } from "node:crypto";
import { z } from "zod";
import { emptySnapshot } from "@/lib/contracts/clinical";
import { errorResponse, HttpError, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";
import {
  parseZod,
  requireAuthContext,
  requireRole,
  resolveAuthorizedConsultation,
  UUID_REGEX,
} from "@/lib/server/scope";

const UpsertTranscriptSchema = z.object({
  consultationId: z.string().regex(UUID_REGEX, "Invalid consultationId"),
  segmentId: z.string().regex(UUID_REGEX).optional(),
  sequence: z.number().int().min(0).max(999),
  text: z.string().trim().min(1).max(8000),
  speaker: z.enum(["doctor", "clinician", "patient", "unknown"]).default("unknown"),
  language: z.enum(["en", "hi", "Hinglish", "unknown"]).default("unknown"),
  startMs: z.number().int().min(0).max(86_400_000).optional(),
  endMs: z.number().int().min(0).max(86_400_000).optional(),
  sourceType: z.enum(["speech", "typed"]).default("speech"),
});

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["doctor"]);

    const body = await readJson(request, 65536);
    const input = parseZod(UpsertTranscriptSchema, body);

    const consultation = await resolveAuthorizedConsultation(
      admin,
      principal,
      input.consultationId,
      "doctor_write"
    );
    if (consultation.status === "completed") {
      throw new HttpError(409, "ENCOUNTER_CLOSED", "Cannot append transcript to an approved encounter.");
    }

    // Ensure parent clinical_drafts exists for FK (consultation_id -> clinical_drafts.consultation_id)
    const { error: draftInitError } = await admin.from("clinical_drafts").upsert(
      {
        consultation_id: input.consultationId,
        snapshot: emptySnapshot(),
        revision: 0,
        updated_by: principal.id,
      },
      { onConflict: "consultation_id", ignoreDuplicates: true }
    );
    if (draftInitError) {
      throw new HttpError(503, "DRAFT_INIT_FAILED", "Could not initialize clinical draft container.");
    }

    const dbSpeaker = input.speaker === "doctor" ? "clinician" : input.speaker;
    const startMs = input.startMs ?? null;
    const endMs =
      input.endMs !== undefined && startMs !== null
        ? Math.max(startMs, input.endMs)
        : input.endMs ?? null;

    const existingSegRes = await admin
      .from("clinical_segments")
      .select("id")
      .eq("consultation_id", input.consultationId)
      .eq("sequence", input.sequence)
      .maybeSingle();

    const segId = existingSegRes.data?.id ?? input.segmentId ?? randomUUID();

    const { data: segment, error: upsertError } = await admin
      .from("clinical_segments")
      .upsert(
        {
          id: segId,
          consultation_id: input.consultationId,
          sequence: input.sequence,
          text: input.text.trim(),
          speaker: dbSpeaker,
          language: input.language,
          start_ms: startMs,
          end_ms: endMs,
          source_type: input.sourceType,
          created_by: principal.id,
        },
        { onConflict: "consultation_id,sequence" }
      )
      .select("*")
      .single();

    if (upsertError || !segment) {
      throw new HttpError(503, "SEGMENT_UPSERT_FAILED", "Failed to persist transcript segment.");
    }

    const nextRevision = (consultation.revision ?? 0) + 1;
    const { error: revError } = await admin
      .from("consultations")
      .update({ revision: nextRevision })
      .eq("id", input.consultationId);
    if (revError) {
      throw new HttpError(503, "REVISION_UPDATE_FAILED", "Failed to advance consultation revision.");
    }

    return privateJson({
      data: {
        segment,
        revision: nextRevision,
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
