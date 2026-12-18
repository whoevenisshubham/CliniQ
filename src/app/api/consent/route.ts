import { z } from "zod";
import { errorResponse, HttpError, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";
import { parseZod, requireAuthContext, resolveAuthorizedConsultation, UUID_REGEX } from "@/lib/server/scope";

const ConsentJsonSchema = z.object({
  consultationId: z.string().regex(UUID_REGEX),
  consentType: z.enum(["voice", "otp_esign", "written"]).default("written"),
  otpVerified: z.boolean().default(false),
});

export async function GET(request: Request) {
  try {
    const { admin, principal } = await requireAuthContext();
    const { searchParams } = new URL(request.url);
    const consultationId = searchParams.get("consultationId");
    if (!consultationId || !UUID_REGEX.test(consultationId)) {
      throw new HttpError(400, "INVALID_ID", "Valid consultationId query param is required.");
    }

    await resolveAuthorizedConsultation(admin, principal, consultationId, "read");
    const { data, error } = await admin
      .from("consent_records")
      .select("*")
      .eq("consultation_id", consultationId)
      .order("recorded_at", { ascending: false });
    if (error) throw error;

    return privateJson({ records: data ?? [] });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { admin, principal } = await requireAuthContext();
    const contentType = (request.headers.get("content-type") ?? "").toLowerCase();

    let consultationId = "";
    let consentType: "voice" | "otp_esign" | "written" = "voice";
    let otpVerified = false;
    let audioUrl: string | null = null;
    let filename: string | null = null;
    let storagePersisted = false;

    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const cid = formData.get("consultationId");
      const audioBlob = formData.get("audio");
      const rawType = formData.get("consentType");
      if (typeof cid !== "string" || !UUID_REGEX.test(cid)) {
        throw new HttpError(400, "INVALID_ID", "Valid consultationId is required.");
      }
      consultationId = cid;
      if (rawType === "otp_esign" || rawType === "written" || rawType === "voice") {
        consentType = rawType;
      }

      const consultation = await resolveAuthorizedConsultation(admin, principal, consultationId, "read");

      if (audioBlob instanceof Blob && audioBlob.size > 0) {
        if (audioBlob.size > 5 * 1024 * 1024) {
          throw new HttpError(413, "FILE_TOO_LARGE", "Consent audio exceeds 5 MiB limit.");
        }
        const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
        filename = `consent_${consultation.id}_${timestamp}.webm`;
        const buffer = Buffer.from(await audioBlob.arrayBuffer());
        const upload = await admin.storage.from("consent-recordings").upload(filename, buffer, {
          contentType: audioBlob.type || "audio/webm",
          upsert: false,
        });
        if (!upload.error) {
          storagePersisted = true;
          audioUrl = `storage://consent-recordings/${upload.data.path}`;
        } else {
          audioUrl = `consent://${consultation.id}/${filename}`;
        }
      }

      const now = new Date().toISOString();
      const { data: record, error: insErr } = await admin
        .from("consent_records")
        .insert({
          consultation_id: consultation.id,
          patient_id: consultation.patient_id,
          consent_type: consentType,
          audio_url: audioUrl,
          otp_verified: otpVerified,
          recorded_at: now,
        })
        .select("*")
        .single();
      if (insErr) throw insErr;

      await admin
        .from("consultations")
        .update({ consent_recorded: true, consent_timestamp: now })
        .eq("id", consultation.id);

      return privateJson({
        ok: true,
        persisted: true,
        storage_persisted: storagePersisted,
        consent_url: audioUrl,
        filename,
        record,
      });
    }

    const input = parseZod(ConsentJsonSchema, await readJson(request));
    consultationId = input.consultationId;
    consentType = input.consentType;
    otpVerified = input.otpVerified;

    const consultation = await resolveAuthorizedConsultation(admin, principal, consultationId, "read");
    const now = new Date().toISOString();
    const { data: record, error } = await admin
      .from("consent_records")
      .insert({
        consultation_id: consultation.id,
        patient_id: consultation.patient_id,
        consent_type: consentType,
        otp_verified: otpVerified,
        recorded_at: now,
      })
      .select("*")
      .single();
    if (error) throw error;

    await admin
      .from("consultations")
      .update({ consent_recorded: true, consent_timestamp: now })
      .eq("id", consultation.id);

    return privateJson({ ok: true, persisted: true, record }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
