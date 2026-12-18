import { getSupabaseAdminClient } from "@/lib/supabase-server";
import { errorResponse, HttpError, privateJson } from "@/lib/server/http";

const HEX_HASH_RE = /^[a-f0-9]{16,64}$/i;

export async function GET(_request: Request, context: { params: Promise<{ hash: string }> }) {
  try {
    const rawHash = (await context.params).hash?.trim() ?? "";
    if (!HEX_HASH_RE.test(rawHash)) {
      throw new HttpError(400, "INVALID_HASH", "Provide a valid 16-64 character hexadecimal SHA-256 hash.");
    }

    const admin = getSupabaseAdminClient();
    let query = admin
      .from("emr_versions")
      .select(
        `
        id,reviewed_at,version_no,verification_hash,audit_chain_prev,snapshot,
        reviewer:users!emr_versions_reviewed_by_fkey(name,department),
        consultations!emr_versions_consultation_id_fkey(workspace_id,workspaces(name))
      `
      )
      .limit(1);

    if (rawHash.length === 64) {
      query = query.eq("verification_hash", rawHash.toLowerCase());
    } else {
      query = query.ilike("verification_hash", `${rawHash.toLowerCase()}%`);
    }

    const { data, error } = await query.maybeSingle();
    if (error) {
      throw new HttpError(503, "VERIFY_UNAVAILABLE", "Verification service temporarily unavailable.");
    }
    if (!data) {
      return privateJson({ verified: false, message: "No sealed prescription matches this verification hash." }, 404);
    }

    const snap = (data.snapshot ?? {}) as { diagnosis?: unknown[]; medications?: unknown[] };
    const reviewer = data.reviewer as unknown as { name?: string; department?: string | null } | null;
    const consult = data.consultations as unknown as { workspaces?: { name?: string } | null } | null;

    // Strictly zero PHI (no patient name, DOB, complaint, or medication names exposed publicly)
    return privateJson({
      verified: true,
      verification_hash: data.verification_hash,
      audit_chain_prev: data.audit_chain_prev ?? null,
      reviewed_at: data.reviewed_at,
      version_no: data.version_no,
      clinician_name: reviewer?.name ?? "Verified Clinician",
      clinician_department: reviewer?.department ?? null,
      clinic_name: consult?.workspaces?.name ?? "CliniQ+ Clinic",
      diagnosis_count: Array.isArray(snap.diagnosis) ? snap.diagnosis.length : 0,
      medication_count: Array.isArray(snap.medications) ? snap.medications.length : 0,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
