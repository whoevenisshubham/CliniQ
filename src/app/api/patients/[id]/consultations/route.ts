import { errorResponse, privateJson } from "@/lib/server/http";
import { requireAuthContext, resolveAuthorizedPatient } from "@/lib/server/scope";

type SnapshotShape = {
  chief_complaint?: string | null;
  physical_examination?: string | null;
  symptoms?: string[];
  diagnosis?: string[];
  medications?: Array<{ name: string; dose?: string | null; frequency?: string | null }>;
  lab_tests_ordered?: string[];
  vitals?: Array<{ name: string; value: number | null; unit: string }>;
  clinical_summary?: string | null;
};

function snapshotToCompatEmr(snapshot: SnapshotShape, icdCodes: unknown, vernacularSummary: unknown) {
  const vitalsRecord: Record<string, number> = {};
  for (const v of snapshot.vitals ?? []) {
    if (typeof v.value === "number") vitalsRecord[v.name] = v.value;
  }
  return {
    chief_complaint: snapshot.chief_complaint ?? "",
    physical_examination: snapshot.physical_examination ?? "",
    symptoms: snapshot.symptoms ?? [],
    diagnosis: snapshot.diagnosis ?? [],
    icd_codes: Array.isArray(icdCodes) ? icdCodes : [],
    medications: (snapshot.medications ?? []).map((m) => ({
      name: m.name,
      dosage: m.dose ?? "",
      frequency: m.frequency ?? "",
    })),
    lab_tests_ordered: snapshot.lab_tests_ordered ?? [],
    vitals: vitalsRecord,
    clinical_summary: snapshot.clinical_summary ?? null,
    vernacular_summary: vernacularSummary ?? null,
  };
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { admin, principal } = await requireAuthContext();
    const patient = await resolveAuthorizedPatient(admin, principal, id);

    let query = admin
      .from("consultations")
      .select(
        `
        id,patient_id,doctor_id,workspace_id,started_at,ended_at,status,consultation_type,chief_complaint,mode,duration_sec,
        doctor:users!consultations_doctor_id_fkey (name,department),
        emr_versions!emr_versions_consultation_id_fkey (id,version_no,snapshot,icd_codes,verification_hash,vernacular_summary,follow_up_due_at,reviewed_at)
      `
      )
      .eq("patient_id", patient.id)
      .order("started_at", { ascending: false })
      .limit(50);

    // Patients never read unapproved draft consultations
    if (principal.role === "patient") {
      query = query.eq("status", "completed");
    }

    const { data, error } = await query;
    if (error) throw error;

    const consultations = (data ?? [])
      .map((c) => {
        const versions = Array.isArray(c.emr_versions)
          ? [...c.emr_versions].sort((a, b) => (b.version_no ?? 0) - (a.version_no ?? 0))
          : [];
        if (principal.role === "patient" && versions.length === 0) return null;

        const latestVersion = versions[0] ?? null;
        const compatEntries = latestVersion
          ? [snapshotToCompatEmr((latestVersion.snapshot ?? {}) as SnapshotShape, latestVersion.icd_codes, latestVersion.vernacular_summary)]
          : [];

        return {
          ...c,
          emr_versions: versions,
          emr_entries: compatEntries,
        };
      })
      .filter(Boolean);

    return privateJson({ consultations });
  } catch (error) {
    return errorResponse(error);
  }
}
