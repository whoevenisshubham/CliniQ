import { z } from "zod";
import { checkSafetyConsistencies } from "@/lib/safety-guard";
import { errorResponse, HttpError, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";
import {
  getActiveWorkspaceIds,
  parseZod,
  requireAuthContext,
  requireRole,
  resolveAuthorizedConsultation,
  UUID_REGEX,
} from "@/lib/server/scope";

const SafetyPostSchema = z.object({
  medications: z.array(z.union([z.string().trim().min(1), z.object({ name: z.string().trim().min(1) })])).max(30),
  patientAllergies: z.array(z.string().trim().min(1)).max(30).optional(),
  consultationId: z.string().optional(),
});

const SafetyPatchSchema = z.object({
  id: z.string().regex(UUID_REGEX),
  acknowledged: z.boolean().default(true),
  override_reason: z.string().trim().min(3).max(500).optional(),
});

export async function GET(request: Request) {
  try {
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["doctor", "admin"]);

    const { searchParams } = new URL(request.url);
    const consultationId = searchParams.get("consultationId");
    const acknowledged = searchParams.get("acknowledged");

    if (consultationId && UUID_REGEX.test(consultationId)) {
      await resolveAuthorizedConsultation(admin, principal, consultationId, "read");
      let q = admin.from("safety_alerts").select("*").eq("consultation_id", consultationId).order("created_at", { ascending: false });
      if (acknowledged === "true") q = q.eq("acknowledged", true);
      if (acknowledged === "false") q = q.eq("acknowledged", false);
      const { data, error } = await q;
      if (error) throw error;
      return privateJson({ alerts: data ?? [] });
    }

    const workspaces = getActiveWorkspaceIds(principal);
    if (!workspaces.length) return privateJson({ alerts: [] });

    let visitsQuery = admin.from("consultations").select("id").in("workspace_id", workspaces).limit(200);
    if (principal.role === "doctor") visitsQuery = visitsQuery.eq("doctor_id", principal.id);
    const { data: visits } = await visitsQuery;
    const visitIds = (visits ?? []).map((v) => v.id);
    if (!visitIds.length) return privateJson({ alerts: [] });

    let alertQuery = admin
      .from("safety_alerts")
      .select("*, consultations(id,patient_id,started_at,patients(name))")
      .in("consultation_id", visitIds)
      .order("created_at", { ascending: false })
      .limit(100);
    if (acknowledged === "true") alertQuery = alertQuery.eq("acknowledged", true);
    if (acknowledged === "false") alertQuery = alertQuery.eq("acknowledged", false);

    const { data, error } = await alertQuery;
    if (error) throw error;
    return privateJson({ alerts: data ?? [] });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["doctor"]);

    const input = parseZod(SafetyPostSchema, await readJson(request, 32768));
    if (!input.medications.length) {
      return privateJson({ alerts: [], checked_at: new Date().toISOString() });
    }

    const medNames = input.medications.map((m) => (typeof m === "string" ? m : m.name));
    let allergies = input.patientAllergies ?? [];
    let validConsultationId: string | null = null;

    if (input.consultationId && UUID_REGEX.test(input.consultationId)) {
      const consultation = await resolveAuthorizedConsultation(admin, principal, input.consultationId, "doctor_write");
      validConsultationId = consultation.id;
      if (!allergies.length) {
        const { data: patient } = await admin
          .from("patients")
          .select("allergies")
          .eq("id", consultation.patient_id)
          .maybeSingle();
        if (Array.isArray(patient?.allergies)) {
          allergies = patient.allergies;
        }
      }
    }

    const alerts = checkSafetyConsistencies({
      prescribedMeds: medNames,
      patientAllergies: allergies,
      consultationId: validConsultationId ?? "stateless",
    });

    if (validConsultationId && alerts.length) {
      const { data: existingAlerts } = await admin
        .from("safety_alerts")
        .select("title")
        .eq("consultation_id", validConsultationId);
      const existingTitles = new Set((existingAlerts ?? []).map((a) => a.title));
      const newRows = alerts
        .filter((a) => !existingTitles.has(a.title))
        .map((a) => ({
          consultation_id: validConsultationId,
          alert_type: a.alert_type,
          severity: a.severity,
          title: a.title,
          description: a.description,
          drug_a: a.drug_a ?? null,
          drug_b: a.drug_b ?? null,
          mechanism: a.mechanism ?? null,
          alternatives: a.alternatives ?? [],
          acknowledged: false,
        }));
      if (newRows.length) {
        await admin.from("safety_alerts").insert(newRows);
      }
    }

    return privateJson({ alerts, checked_at: new Date().toISOString() });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    requireSameOrigin(request);
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["doctor"]);

    const input = parseZod(SafetyPatchSchema, await readJson(request));
    const { data: alert } = await admin
      .from("safety_alerts")
      .select("id,consultation_id")
      .eq("id", input.id)
      .maybeSingle();
    if (!alert) throw new HttpError(404, "NOT_FOUND", "Safety alert not found.");

    await resolveAuthorizedConsultation(admin, principal, alert.consultation_id, "doctor_write");

    const { data: updated, error } = await admin
      .from("safety_alerts")
      .update({
        acknowledged: input.acknowledged,
        acknowledged_by: input.acknowledged ? principal.id : null,
        override_reason: input.override_reason ?? null,
      })
      .eq("id", alert.id)
      .select("*")
      .single();
    if (error) throw error;

    return privateJson({ alert: updated });
  } catch (error) {
    return errorResponse(error);
  }
}
