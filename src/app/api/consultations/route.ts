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
  resolveAuthorizedConsultation,
  resolveAuthorizedPatient,
  UUID_REGEX,
} from "@/lib/server/scope";
import { broadcastQueueChange } from "@/lib/server/realtime/queue-broadcast";

const CreateConsultationSchema = z.object({
  patient_id: z.string().regex(UUID_REGEX),
  doctor_id: z.string().regex(UUID_REGEX).optional(),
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

    const workspaces = getActiveWorkspaceIds(principal);
    const workspaceId = workspaces[0];
    if (!workspaceId) throw new HttpError(403, "WORKSPACE_REQUIRED", "Active workspace required.");

    const input = parseZod(CreateConsultationSchema, await readJson(request));
    const patient = await resolveAuthorizedPatient(admin, principal, input.patient_id);
    const doctorId = principal.role === "doctor" ? principal.id : input.doctor_id;
    if (!doctorId) throw new HttpError(400, "INVALID_INPUT", "doctor_id is required.");

    const { data: consultation, error } = await admin
      .from("consultations")
      .insert({
        patient_id: patient.id,
        doctor_id: doctorId,
        workspace_id: workspaceId,
        consultation_type: input.consultation_type,
        chief_complaint: input.chief_complaint,
        mode: input.mode,
        status: "active",
        started_at: new Date().toISOString(),
        consent_recorded: false,
        revision: 0,
      })
      .select("*")
      .single();

    if (error) throw error;

    const initialSnapshot = {
      ...emptySnapshot(),
      chief_complaint: input.chief_complaint || null,
    };
    const { error: draftErr } = await admin.from("clinical_drafts").insert({
      consultation_id: consultation.id,
      revision: 0,
      snapshot: initialSnapshot,
      provenance: {},
      updated_by: principal.id,
    });
    if (draftErr) throw draftErr;

    const timestamp = new Date().toISOString();
    const hash = await hashAuditEntry(GENESIS_HASH, "CONSULTATION_STARTED", { consultationId: consultation.id }, timestamp);
    const { error: auditErr } = await admin.from("audit_log").insert({
      id: randomUUID(),
      consultation_id: consultation.id,
      event_type: "encounter_created",
      actor_id: principal.id,
      actor_role: principal.role,
      payload: { consultationType: input.consultation_type },
      timestamp,
      hash,
      previous_hash: GENESIS_HASH,
      workspace_id: workspaceId,
      sequence_no: 1,
      event_version: 1,
    });
    if (auditErr) throw auditErr;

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
