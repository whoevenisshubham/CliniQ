import { errorResponse, privateJson } from "@/lib/server/http";
import { getActiveWorkspaceIds, requireAuthContext, requireRole } from "@/lib/server/scope";

export async function GET(request: Request) {
  try {
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["admin"]);

    const workspaces = getActiveWorkspaceIds(principal);
    if (!workspaces.length) return privateJson({ consultations: [] });

    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status");
    const type = searchParams.get("type");
    const search = searchParams.get("search")?.trim().toLowerCase() ?? "";
    const parsedLimit = Number(searchParams.get("limit") ?? "50");
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(1, Math.trunc(parsedLimit)), 100) : 50;

    let query = admin
      .from("consultations")
      .select(
        `
        id,patient_id,doctor_id,workspace_id,started_at,ended_at,status,consultation_type,chief_complaint,mode,duration_sec,revision,
        patient:patients!consultations_patient_id_fkey (name,abha_id,phone),
        doctor:users!consultations_doctor_id_fkey (name,department),
        emr_versions!emr_versions_consultation_id_fkey (id,version_no,snapshot,icd_codes,reviewed_at),
        emr_entries (*),
        billing:billing_drafts (total,total_paise,status,payment_status)
      `
      )
      .in("workspace_id", workspaces)
      .order("started_at", { ascending: false })
      .limit(limit);

    if (status && ["active", "completed", "draft", "cancelled"].includes(status)) {
      query = query.eq("status", status);
    }
    if (type && ["general", "followup", "emergency", "triage", "teleconsult"].includes(type)) {
      query = query.eq("consultation_type", type);
    }

    const { data, error } = await query;
    if (error) throw error;

    let results = data ?? [];
    if (search) {
      results = results.filter((c: Record<string, unknown>) => {
        const patient = c.patient as { name?: string } | null;
        const doctor = c.doctor as { name?: string } | null;
        const complaint = c.chief_complaint as string | null;
        return (
          patient?.name?.toLowerCase().includes(search) ||
          doctor?.name?.toLowerCase().includes(search) ||
          complaint?.toLowerCase().includes(search)
        );
      });
    }

    return privateJson({ consultations: results });
  } catch (error) {
    return errorResponse(error);
  }
}
