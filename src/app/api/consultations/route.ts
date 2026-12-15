import { randomUUID } from "node:crypto";
import { z } from "zod";
import { emptySnapshot } from "@/lib/contracts/clinical";
import { GENESIS_HASH, hashAuditEntry } from "@/lib/audit-chain";
import { errorResponse, HttpError, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";
import {
  getActiveWorkspaceIds,
  parseZod,
  requireAuthContext,
  requireRole,
  resolveActiveWorkspaceId,
  resolveAuthorizedConsultation,
  resolveAuthorizedPatient,
  UUID_REGEX,
} from "@/lib/server/scope";
import { broadcastQueueChange } from "@/lib/server/realtime/queue-broadcast";

const CreateConsultationSchema = z.object({
  patient_id: z.string().regex(UUID_REGEX),
  doctor_id: z.string().regex(UUID_REGEX).optional(),
  workspace_id: z.string().regex(UUID_REGEX).optional(),
  idempotency_key: z.string().trim().min(1).max(128).optional(),
  consultation_type: z.enum(["general", "followup", "emergency", "triage", "teleconsult"]).default("general"),
  chief_complaint: z.string().trim().max(2000).default(""),
  mode: z.enum(["in-person", "teleconsult"]).default("in-person"),
});

const PatchConsultationSchema = z.object({
  id: z.string().regex(UUID_REGEX),
  status: z.enum(["active", "completed", "draft", "cancelled"]).optional(),
  ended_at: z.string().optional().nullable(),
  chief_complaint: z.string().trim().max(2000).optional(),
  consent_recorded: z.boolean().optional(),
  consent_timestamp: z.string().optional().nullable(),
});

export async function GET(request: Request) {
  try {
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["doctor", "patient", "admin"]);

    const { searchParams } = new URL(request.url);
    const doctorId = searchParams.get("doctor_id");
    const patientId = searchParams.get("patient_id");
    const status = searchParams.get("status");

    let query = admin
      .from("consultations")
      .select(
        `
        *,
        patients(id,name,dob,gender,blood_group,allergies,chronic_conditions),
        doctor:users!consultations_doctor_id_fkey(id,name,department),
        clinical_drafts(consultation_id,revision,snapshot,icd_codes,vernacular_summary,follow_up_due_at,updated_at),
        emr_versions!emr_versions_consultation_id_fkey(id,version_no,snapshot,icd_codes,verification_hash,reviewed_at),
        billing_drafts(id,total,total_paise,status,payment_status)
      `
      )
      .order("started_at", { ascending: false })
      .limit(50);

    if (principal.role === "patient") {
      const { data: ownPatient } = await admin.from("patients").select("id").eq("user_id", principal.id).maybeSingle();
      if (!ownPatient) return privateJson({ consultations: [] });
      query = query.eq("patient_id", ownPatient.id).eq("status", "completed");
    } else {
      const workspaces = getActiveWorkspaceIds(principal);
      if (!workspaces.length) return privateJson({ consultations: [] });
      query = query.in("workspace_id", workspaces);
      if (principal.role === "doctor") {
        query = query.eq("doctor_id", principal.id);
      } else if (doctorId && UUID_REGEX.test(doctorId)) {
        query = query.eq("doctor_id", doctorId);
      }
      if (patientId && UUID_REGEX.test(patientId)) {
        query = query.eq("patient_id", patientId);
      }
    }

    if (status && ["active", "completed", "draft", "cancelled"].includes(status)) {
      query = query.eq("status", status);
    }

    const { data, error } = await query;
    if (error) throw error;

    // Never expose unapproved clinical_drafts to patients
    const consultations = (data ?? []).map((c) => {
      if (principal.role === "patient") {
        const { clinical_drafts: _omit, ...rest } = c as Record<string, unknown>;
        void _omit;
        return rest;
      }
      return c;
    });

    return privateJson({ consultations });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["doctor", "receptionist"]);

    const input = parseZod(CreateConsultationSchema, await readJson(request));
    const workspaceId = resolveActiveWorkspaceId(principal, input.workspace_id);
    const patient = await resolveAuthorizedPatient(admin, principal, input.patient_id);
    const doctorId = principal.role === "doctor" ? principal.id : input.doctor_id;
    if (!doctorId) throw new HttpError(400, "INVALID_INPUT", "doctor_id is required.");

    if (principal.role === "receptionist") {
      const { data: docMem } = await admin
        .from("workspace_memberships")
        .select("user_id")
        .eq("workspace_id", workspaceId)
        .eq("user_id", doctorId)
        .eq("role", "doctor")
        .eq("status", "active")
        .maybeSingle();
      if (!docMem) {
        throw new HttpError(403, "FORBIDDEN", "Selected doctor is not an active member of this workspace.");
      }
    }

    const idempotencyKey =
      request.headers.get("idempotency-key")?.trim() || input.idempotency_key || null;

    const startedAt = new Date().toISOString();
    const initialSnapshot = {
      ...emptySnapshot(),
      chief_complaint: input.chief_complaint || null,
    };
    const auditId = randomUUID();
    const hash = await hashAuditEntry(
      GENESIS_HASH,
      "CONSULTATION_STARTED",
      { patientId: patient.id, doctorId, workspaceId },
      startedAt
    );

    const { data: consultation, error } = await admin.rpc("create_consultation_atomic", {
      p_patient_id: patient.id,
      p_doctor_id: doctorId,
      p_workspace_id: workspaceId,
      p_consultation_type: input.consultation_type,
      p_chief_complaint: input.chief_complaint,
      p_mode: input.mode,
      p_actor_id: principal.id,
      p_actor_role: principal.role,
      p_snapshot: initialSnapshot,
      p_audit_id: auditId,
      p_audit_hash: hash,
      p_previous_hash: GENESIS_HASH,
      p_started_at: startedAt,
      p_idempotency_key: idempotencyKey,
    });

    if (error || !consultation) {
      throw error ?? new HttpError(500, "CONSULTATION_CREATE_FAILED", "Failed to initialize consultation.");
    }

    return privateJson({ consultation }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    requireSameOrigin(request);
    const { admin, principal } = await requireAuthContext();
    const input = parseZod(PatchConsultationSchema, await readJson(request));

    const existing = await resolveAuthorizedConsultation(admin, principal, input.id, "doctor_write");

    const update: Record<string, unknown> = {
      revision: (typeof existing.revision === "number" ? existing.revision : 0) + 1,
    };
    if (input.status) update.status = input.status;
    if (input.ended_at !== undefined) update.ended_at = input.ended_at;
    if (input.chief_complaint !== undefined) update.chief_complaint = input.chief_complaint;
    if (input.consent_recorded !== undefined) update.consent_recorded = input.consent_recorded;
    if (input.consent_timestamp !== undefined) update.consent_timestamp = input.consent_timestamp;

    const { data: consultation, error } = await admin
      .from("consultations")
      .update(update)
      .eq("id", existing.id)
      .select("*")
      .single();

    if (error) throw error;

    if (input.status === "completed") {
      await broadcastQueueChange(existing.workspace_id, {
        type: "consultation_completed",
        status: "completed",
      });
    }

    return privateJson({ consultation });
  } catch (error) {
    return errorResponse(error);
  }
}
