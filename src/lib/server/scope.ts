import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ZodType } from "zod";
import { getSupabaseAdminClient, getSupabaseServerClient } from "@/lib/supabase-server";
import { resolvePrincipal, type Principal } from "@/lib/server/auth/context";
import { HttpError } from "@/lib/server/http";

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function requireAuthContext() {
  const client = await getSupabaseServerClient();
  const principal = await resolvePrincipal(client);
  const admin = getSupabaseAdminClient();
  return { client, admin, principal };
}

export function requireRole(principal: Principal, allowed: readonly string[]) {
  if (!allowed.includes(principal.role)) {
    throw new HttpError(403, "FORBIDDEN", "You do not have permission for this action.");
  }
}

export function getActiveWorkspaceIds(principal: Principal): string[] {
  return (principal.memberships ?? [])
    .filter((m) => m.status === "active")
    .map((m) => m.workspace_id);
}

export function resolveActiveWorkspaceId(
  principal: Principal,
  requestedWorkspaceId?: string | null
): string {
  const activeWorkspaces = getActiveWorkspaceIds(principal);
  if (requestedWorkspaceId) {
    if (!activeWorkspaces.includes(requestedWorkspaceId)) {
      throw new HttpError(403, "FORBIDDEN", "Target workspace is outside your active membership scope.");
    }
    return requestedWorkspaceId;
  }
  if (activeWorkspaces.length === 0) {
    throw new HttpError(403, "WORKSPACE_REQUIRED", "Active workspace required.");
  }
  if (activeWorkspaces.length > 1) {
    throw new HttpError(
      400,
      "WORKSPACE_SELECTION_REQUIRED",
      "Multiple active workspaces found. Specify workspace_id explicitly."
    );
  }
  return activeWorkspaces[0];
}

export function parseZod<T>(schema: ZodType<T>, data: unknown): T {
  const res = schema.safeParse(data);
  if (!res.success) {
    const issue = res.error.issues[0];
    throw new HttpError(400, "INVALID_INPUT", issue ? `${issue.path.join(".") || "input"}: ${issue.message}` : "Invalid request payload.");
  }
  return res.data;
}

/**
 * Resolves a patient record by either patients.id or patients.user_id, enforcing
 * strict ownership (patients see only themselves) or active care/workspace scope.
 */
export async function resolveAuthorizedPatient(
  admin: SupabaseClient,
  principal: Principal,
  idOrUserId: string,
  options: { requireClinicalScope?: boolean } = {}
) {
  if (!UUID_REGEX.test(idOrUserId)) {
    throw new HttpError(400, "INVALID_ID", "Invalid patient identifier.");
  }

  if (principal.role === "patient" && principal.demoSession?.demoPatientId) {
    if (idOrUserId !== principal.id && idOrUserId !== principal.demoSession.demoPatientId) {
      throw new HttpError(403, "FORBIDDEN", "You can only access your own patient records.");
    }
    const { data: demoPat } = await admin
      .from("patients")
      .select("*")
      .eq("id", principal.demoSession.demoPatientId)
      .eq("demo_workspace_id", principal.demoSession.workspaceId)
      .maybeSingle();
    if (!demoPat) {
      throw new HttpError(404, "NOT_FOUND", "Demo patient record not found.");
    }
    return demoPat;
  }

  const { data: byUser } = await admin
    .from("patients")
    .select("*")
    .eq("user_id", idOrUserId)
    .maybeSingle();

  const patient =
    byUser ??
    (
      await admin
        .from("patients")
        .select("*")
        .eq("id", idOrUserId)
        .maybeSingle()
    ).data;

  if (!patient) {
    throw new HttpError(404, "NOT_FOUND", "Patient record not found.");
  }

  if (principal.demoSession && patient.demo_workspace_id !== principal.demoSession.workspaceId) {
    throw new HttpError(403, "FORBIDDEN", "Patient record is outside your active demo sandbox.");
  }

  if (principal.role === "patient") {
    if (patient.user_id !== principal.id) {
      throw new HttpError(403, "FORBIDDEN", "Cannot access another patient's record.");
    }
    return patient;
  }

  const workspaces = getActiveWorkspaceIds(principal);
  if (!workspaces.length) {
    throw new HttpError(403, "MEMBERSHIP_REQUIRED", "An active workspace membership is required.");
  }

  if (principal.role === "admin") {
    // Admin may inspect patients linked to their workspace
    const { data: rel } = await admin
      .from("care_relationships")
      .select("id")
      .eq("patient_id", patient.id)
      .in("workspace_id", workspaces)
      .is("revoked_at", null)
      .limit(1)
      .maybeSingle();
    if (!rel) throw new HttpError(404, "NOT_FOUND", "Patient not in workspace scope.");
    return patient;
  }

  let relQuery = admin
    .from("care_relationships")
    .select("id,workspace_id,scope")
    .eq("patient_id", patient.id)
    .eq("provider_id", principal.id)
    .in("workspace_id", workspaces)
    .is("revoked_at", null);

  if (options.requireClinicalScope) {
    relQuery = relQuery.eq("scope", "clinical");
  }

  const { data: rels } = await relQuery.limit(1);
  if (!rels?.length) {
    throw new HttpError(403, "FORBIDDEN", "Patient is not linked to your active care relationship.");
  }
  return patient;
}

/**
 * Verifies the caller can access a specific consultation (treating doctor, workspace
 * receptionist/admin for metadata, or owning patient for read-only views).
 */
export async function resolveAuthorizedConsultation(
  admin: SupabaseClient,
  principal: Principal,
  consultationId: string,
  mode: "read" | "doctor_write" = "read"
) {
  if (!UUID_REGEX.test(consultationId)) {
    throw new HttpError(400, "INVALID_ID", "Invalid consultation identifier.");
  }

  const { data: consultation, error } = await admin
    .from("consultations")
    .select("*")
    .eq("id", consultationId)
    .maybeSingle();

  if (error || !consultation) {
    throw new HttpError(404, "NOT_FOUND", "Consultation not found.");
  }

  if (principal.role === "patient") {
    if (mode === "doctor_write") {
      throw new HttpError(403, "PROVIDER_REQUIRED", "Clinician access is required.");
    }
    const { data: patient } = await admin
      .from("patients")
      .select("id")
      .eq("id", consultation.patient_id)
      .eq("user_id", principal.id)
      .maybeSingle();
    if (!patient) throw new HttpError(403, "FORBIDDEN", "Cannot access another patient's consultation.");
    return consultation;
  }

  const workspaces = getActiveWorkspaceIds(principal);
  if (consultation.workspace_id && !workspaces.includes(consultation.workspace_id)) {
    throw new HttpError(403, "FORBIDDEN", "Consultation belongs to another workspace.");
  }

  if (mode === "doctor_write") {
    if (principal.role !== "doctor") {
      throw new HttpError(403, "PROVIDER_REQUIRED", "A treating clinician is required.");
    }
    if (consultation.doctor_id && consultation.doctor_id !== principal.id) {
      // Also allow if doctor has an active clinical relationship in same workspace
      const { data: rel } = await admin
        .from("care_relationships")
        .select("id")
        .eq("patient_id", consultation.patient_id)
        .eq("provider_id", principal.id)
        .eq("scope", "clinical")
        .is("revoked_at", null)
        .limit(1)
        .maybeSingle();
      if (!rel) throw new HttpError(403, "FORBIDDEN", "You are not assigned to this consultation.");
    }
  } else if (principal.role === "doctor" && consultation.doctor_id !== principal.id) {
    const { data: rel } = await admin
      .from("care_relationships")
      .select("id")
      .eq("patient_id", consultation.patient_id)
      .eq("provider_id", principal.id)
      .is("revoked_at", null)
      .limit(1)
      .maybeSingle();
    if (!rel) throw new HttpError(403, "FORBIDDEN", "Consultation access denied.");
  }

  return consultation;
}
