import { createHash } from "node:crypto";
import { z } from "zod";
import { hashAuditEntry } from "@/lib/audit-chain";
import { evaluateConsultationSafety } from "@/lib/clinical/safety-rules";
import { validateClinicalSnapshot } from "@/lib/clinical/schema";
import { emptySnapshot, type ClinicalSnapshot } from "@/lib/contracts/clinical";
import { errorResponse, HttpError, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";
import { broadcastQueueChange } from "@/lib/server/realtime/queue-broadcast";
import {
  parseZod,
  requireAuthContext,
  requireRole,
  resolveAuthorizedConsultation,
} from "@/lib/server/scope";

const ApproveSchema = z.object({
  expectedRevision: z.number().int().min(0).optional(),
  acknowledgements: z.record(z.string(), z.string().max(1000)).optional(),
  overrideWarnings: z
    .array(
      z.object({
        alertId: z.string().max(120),
        reason: z.string().trim().min(3).max(500),
      })
    )
    .max(30)
    .optional(),
  icdCodes: z
    .array(
      z.object({
        code: z.string().trim().min(1).max(32),
        description: z.string().max(500).optional(),
        confidence: z.number().min(0).max(1).optional(),
      })
    )
    .max(50)
    .optional(),
  followUpDueAt: z.string().nullable().optional(),
  vernacularSummary: z.record(z.string(), z.unknown()).nullable().optional(),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    requireSameOrigin(request);
    const { id } = await context.params;
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["doctor"]);

    const consultation = await resolveAuthorizedConsultation(admin, principal, id, "doctor_write");
    if (consultation.status === "completed") {
      throw new HttpError(409, "ALREADY_APPROVED", "This consultation has already been approved and sealed.");
    }

    const body = await readJson(request, 131072).catch(() => ({}));
    const input = parseZod(ApproveSchema, body);

    const [{ data: draft, error: draftErr }, { data: patient }, { data: existingVersions }, { data: lastAudit }] =
      await Promise.all([
        admin.from("clinical_drafts").select("*").eq("consultation_id", id).maybeSingle(),
        admin.from("patients").select("id,user_id,name,allergies").eq("id", consultation.patient_id).maybeSingle(),
        admin
          .from("emr_versions")
          .select("version_no")
          .eq("consultation_id", id)
          .order("version_no", { ascending: false })
          .limit(1),
        admin
          .from("audit_log")
          .select("hash,sequence_no")
          .eq("consultation_id", id)
          .order("timestamp", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

    if (draftErr) {
      throw new HttpError(503, "DRAFT_UNAVAILABLE", "Could not load clinical draft.");
    }

    const snapshot: ClinicalSnapshot = (draft?.snapshot as ClinicalSnapshot | undefined) ?? emptySnapshot();
    if (
      input.expectedRevision !== undefined &&
      draft &&
      typeof draft.revision === "number" &&
      draft.revision !== input.expectedRevision
    ) {
      throw new HttpError(409, "REVISION_CONFLICT", "Clinical draft changed since last view. Reload and retry.");
    }

    // Strict 8-key structural invariant check
    try {
      validateClinicalSnapshot(snapshot);
    } catch {
      throw new HttpError(422, "INVALID_SNAPSHOT", "Clinical snapshot failed structural validation.");
    }

    if (!snapshot.chief_complaint?.trim() && snapshot.diagnosis.length === 0 && !snapshot.clinical_summary?.trim()) {
      throw new HttpError(
        422,
        "REVIEW_REQUIRED",
        "Record at least a chief complaint, diagnosis, or clinical summary before sealing EMR."
      );
    }

    const allergies: string[] = Array.isArray(patient?.allergies) ? patient.allergies : [];
    const safetyAlerts = evaluateConsultationSafety({
      snapshot,
      patientAllergies: allergies,
      consultationId: id,
    });
    const criticalAllergies = safetyAlerts.filter(
      (a) => a.severity === "critical" && a.alert_type === "allergy"
    );

    const acknowledgements: Record<string, string> = { ...(input.acknowledgements ?? {}) };
    for (const ov of input.overrideWarnings ?? []) {
      if (ov.alertId && ov.reason) {
        acknowledgements[`override:${ov.alertId}`] = ov.reason;
      }
    }

    if (criticalAllergies.length > 0 && Object.keys(acknowledgements).length === 0) {
      throw new HttpError(
        422,
        "ALLERGY_REVIEW_REQUIRED",
        `Acknowledge or override ${criticalAllergies.length} critical allergy alert(s) before approving.`
      );
    }

    const nowIso = new Date().toISOString();
    const contentSha256 = createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
    const nextVersionNo = (existingVersions?.[0]?.version_no ?? 0) + 1;
    const prevHash = lastAudit?.hash ?? "0".repeat(64);
    const icdCodes = input.icdCodes ?? draft?.icd_codes ?? [];
    const vernacularSummary =
      input.vernacularSummary !== undefined ? input.vernacularSummary : draft?.vernacular_summary ?? null;
    const followUpDueAt =
      input.followUpDueAt !== undefined ? input.followUpDueAt : draft?.follow_up_due_at ?? null;
    const fieldProvenance = draft?.field_provenance ?? {};

    // IMPORTANT: Never UPDATE emr_versions post-insert! trg_emr_version_prepare_seal
    // seals verification_hash & audit_chain_prev inside BEFORE INSERT.
    const { data: approvedVersion, error: versionErr } = await admin
      .from("emr_versions")
      .insert({
        consultation_id: id,
        version_no: nextVersionNo,
        snapshot,
        field_provenance: fieldProvenance,
        reviewed_by: principal.id,
        reviewed_at: nowIso,
        source_revision: draft?.revision ?? 0,
        content_sha256: contentSha256,
        acknowledgements,
        amended_from_id: consultation.amendment_of ?? null,
        icd_codes: icdCodes,
        vernacular_summary: vernacularSummary,
        follow_up_due_at: followUpDueAt,
        audit_chain_prev: prevHash,
      })
      .select("*")
      .single();

    if (versionErr || !approvedVersion) {
      throw new HttpError(
        503,
        "APPROVAL_INSERT_FAILED",
        versionErr?.message || "Failed to seal approved EMR version."
      );
    }

    // Insert immutable prescription records linked to approved_emr_version_id
    let prescriptionsInserted = 0;
    if (snapshot.medications.length > 0) {
      const rxRows = snapshot.medications.map((med) => ({
        consultation_id: id,
        patient_id: consultation.patient_id,
        doctor_id: principal.id,
        approved_emr_version_id: approvedVersion.id,
        medication_item_id: med.id,
        medication_name: med.name,
        dosage: med.dose,
        frequency: med.frequency,
        duration: med.duration,
        route: med.route,
        instructions: med.instructions,
        unknown_fields: med.unknownFields,
      }));
      const { error: rxErr } = await admin.from("prescriptions").insert(rxRows);
      if (rxErr) {
        throw new HttpError(503, "PRESCRIPTION_INSERT_FAILED", "Approved EMR sealed but failed writing prescriptions.");
      }
      prescriptionsInserted = rxRows.length;
    }

    // Mark consultation completed
    const nextConsultRevision = (consultation.revision ?? 0) + 1;
    const { error: consultErr } = await admin
      .from("consultations")
      .update({
        status: "completed",
        ended_at: nowIso,
        finalized_revision: draft?.revision ?? 0,
        revision: nextConsultRevision,
      })
      .eq("id", id);

    if (consultErr) {
      throw new HttpError(503, "CONSULTATION_CLOSE_FAILED", "Failed to finalize consultation status.");
    }

    // Mark active queue entry completed if present
    const { data: completedQueueRows } = await admin
      .from("patient_queue")
      .update({ status: "completed", end_time: nowIso })
      .eq("consultation_ref", id)
      .eq("workspace_id", consultation.workspace_id)
      .in("status", ["in-consultation", "waiting"])
      .select("id");

    const queueCompletedId = completedQueueRows?.[0]?.id ?? null;

    // Append hash-chained audit_log event
    const auditPayload = {
      approved_version_id: approvedVersion.id,
      version_no: nextVersionNo,
      verification_hash: approvedVersion.verification_hash ?? null,
      content_sha256: contentSha256,
      medications_count: prescriptionsInserted,
      icd_codes_count: Array.isArray(icdCodes) ? icdCodes.length : 0,
      acknowledgements_count: Object.keys(acknowledgements).length,
    };
    const nextAuditHash = await hashAuditEntry(
      prevHash,
      "CONSULTATION_ENDED",
      auditPayload,
      nowIso
    );
    const nextSeqNo =
      typeof (lastAudit as { sequence_no?: number | null } | null)?.sequence_no === "number"
        ? ((lastAudit as { sequence_no: number }).sequence_no + 1)
        : 1;

    await admin.from("audit_log").insert({
      consultation_id: id,
      workspace_id: consultation.workspace_id,
      sequence_no: nextSeqNo,
      event_version: 1,
      event_type: "CONSULTATION_ENDED",
      actor_id: principal.id,
      actor_role: principal.role,
      payload: auditPayload,
      timestamp: nowIso,
      previous_hash: prevHash,
      hash: nextAuditHash,
    });

    // Notify linked patient account if present
    if (patient?.user_id) {
      await admin.from("notifications").insert({
        recipient_id: patient.user_id,
        workspace_id: consultation.workspace_id,
        kind: "approved_record",
        resource_id: approvedVersion.id,
      });
    }

    await broadcastQueueChange(consultation.workspace_id, {
      type: "consultation_completed",
      queueId: queueCompletedId ?? undefined,
      status: "completed",
    });

    return privateJson({
      data: {
        approvedVersion,
        prescriptionsInserted,
        queueCompletedId,
        auditHash: nextAuditHash,
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
