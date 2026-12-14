import { z } from "zod";
import { errorResponse, HttpError, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";
import {
  getActiveWorkspaceIds,
  parseZod,
  requireAuthContext,
  requireRole,
  UUID_REGEX,
} from "@/lib/server/scope";

const CreatePatientSchema = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(4).max(30),
  dob: z.string().trim().optional().nullable(),
  gender: z.enum(["M", "F", "Other"]).optional().nullable(),
  blood_group: z.string().trim().max(12).optional().nullable(),
  abha_id: z.string().trim().max(40).optional().nullable(),
  allergies: z.array(z.string().trim().min(1).max(120)).max(20).default([]),
  chronic_conditions: z.array(z.string().trim().min(1).max(120)).max(20).default([]),
  emergency_contact: z.string().trim().max(120).optional().nullable(),
  address: z.string().trim().max(300).optional().nullable(),
  doctor_id: z.string().regex(UUID_REGEX).optional().nullable(),
});

function computeAge(dob: string | null): number | null {
  if (!dob) return null;
  const birth = new Date(dob);
  if (Number.isNaN(birth.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - birth.getFullYear();
  const m = now.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < birth.getDate())) age -= 1;
  return Math.max(age, 0);
}

export async function GET(request: Request) {
  try {
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["doctor", "receptionist", "admin"]);

    const workspaces = getActiveWorkspaceIds(principal);
    if (!workspaces.length) return privateJson({ patients: [] });

    const { searchParams } = new URL(request.url);
    const q = (searchParams.get("q") ?? "").trim().replace(/[,%()]/g, "");

    let relQuery = admin
      .from("care_relationships")
      .select("patient_id")
      .in("workspace_id", workspaces)
      .is("revoked_at", null);

    if (principal.role === "doctor") {
      relQuery = relQuery.eq("provider_id", principal.id).eq("scope", "clinical");
    } else if (principal.role === "receptionist") {
      relQuery = relQuery.eq("provider_id", principal.id);
    }

    const { data: rels, error: relErr } = await relQuery.limit(200);
    if (relErr) throw relErr;
    const allowedIds = [...new Set((rels ?? []).map((r) => r.patient_id))];
    if (!allowedIds.length) return privateJson({ patients: [] });

    let dbQuery = admin
      .from("patients")
      .select("*, users!patients_user_id_fkey(email, role, is_active)")
      .in("id", allowedIds)
      .order("created_at", { ascending: false });

    if (q.length > 0) {
      dbQuery = dbQuery.or(`name.ilike.%${q}%,phone.ilike.%${q}%,abha_id.ilike.%${q}%`);
    }

    const { data: rows, error } = await dbQuery.limit(50);
    if (error) throw error;
    const patientRows = rows ?? [];
    if (!patientRows.length) return privateJson({ patients: [] });

    const ids = patientRows.map((p) => p.id);
    const today = new Date().toISOString().split("T")[0];

    const [{ data: consultations }, { data: appointments }] = await Promise.all([
      admin
        .from("consultations")
        .select("id,patient_id,started_at,status,emr_versions!emr_versions_consultation_id_fkey(snapshot,reviewed_at)")
        .in("patient_id", ids)
        .order("started_at", { ascending: false }),
      admin
        .from("appointments")
        .select("id,patient_id,date,time_slot,status")
        .in("patient_id", ids)
        .gte("date", today)
        .eq("status", "confirmed")
        .order("date", { ascending: true }),
    ]);

    const enriched = patientRows.map((p) => {
      const visits = (consultations ?? []).filter((c) => c.patient_id === p.id);
      const latestVisit = visits[0] ?? null;
      const latestAppt = (appointments ?? []).find((a) => a.patient_id === p.id) ?? null;

      let latestVitals: Record<string, unknown> = {};
      for (const v of visits) {
        const versions = Array.isArray(v.emr_versions) ? v.emr_versions : [];
        if (versions.length > 0) {
          const snap = versions[0]?.snapshot as { vitals?: Array<{ name: string; value: number; unit: string }> } | null;
          if (Array.isArray(snap?.vitals)) {
            latestVitals = Object.fromEntries(snap.vitals.map((vit) => [vit.name, { value: vit.value, unit: vit.unit }]));
            break;
          }
        }
      }

      const conditions = Array.isArray(p.chronic_conditions) ? p.chronic_conditions : [];
      const allergies = Array.isArray(p.allergies) ? p.allergies : [];
      const riskLevel =
        conditions.length >= 2 || allergies.length >= 2
          ? "high"
          : conditions.length === 1 || allergies.length === 1
            ? "moderate"
            : "low";

      return {
        ...p,
        age: computeAge(p.dob),
        total_visits: visits.length,
        last_visit: latestVisit?.started_at ?? null,
        latest_vitals: latestVitals,
        upcoming_appointment: latestAppt ? { date: latestAppt.date, time_slot: latestAppt.time_slot } : null,
        risk_level: riskLevel,
      };
    });

    return privateJson({ patients: enriched });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["receptionist", "doctor", "admin"]);

    const workspaces = getActiveWorkspaceIds(principal);
    const workspaceId = workspaces[0];
    if (!workspaceId) throw new HttpError(403, "WORKSPACE_REQUIRED", "Active workspace required.");

    const input = parseZod(CreatePatientSchema, await readJson(request));

    // Walk-in registration preserves user_id = NULL and uses UUID PK
    const { data: patient, error: patientError } = await admin
      .from("patients")
      .insert({
        user_id: null,
        name: input.name,
        phone: input.phone,
        dob: input.dob || null,
        gender: input.gender || "Other",
        blood_group: input.blood_group || null,
        abha_id: input.abha_id || null,
        allergies: input.allergies.filter(Boolean),
        chronic_conditions: input.chronic_conditions.filter(Boolean),
        emergency_contact: input.emergency_contact || null,
        address: input.address || null,
      })
      .select("*")
      .single();

    if (patientError) {
      if (patientError.code === "23505") {
        throw new HttpError(409, "PATIENT_EXISTS", "A patient with that ABHA ID already exists.");
      }
      throw patientError;
    }

    const relationships: Array<{
      patient_id: string;
      workspace_id: string;
      provider_id: string;
      scope: "intake" | "clinical";
      granted_by: string;
    }> = [];

    if (principal.role === "receptionist") {
      relationships.push({
        patient_id: patient.id,
        workspace_id: workspaceId,
        provider_id: principal.id,
        scope: "intake",
        granted_by: principal.id,
      });
    } else if (principal.role === "doctor") {
      relationships.push({
        patient_id: patient.id,
        workspace_id: workspaceId,
        provider_id: principal.id,
        scope: "clinical",
        granted_by: principal.id,
      });
    }

    if (input.doctor_id && input.doctor_id !== principal.id) {
      relationships.push({
        patient_id: patient.id,
        workspace_id: workspaceId,
        provider_id: input.doctor_id,
        scope: "clinical",
        granted_by: principal.id,
      });
    } else if (principal.role === "receptionist") {
      const { data: activeDoctors } = await admin
        .from("workspace_memberships")
        .select("user_id")
        .eq("workspace_id", workspaceId)
        .eq("role", "doctor")
        .eq("status", "active")
        .limit(10);
      for (const d of activeDoctors ?? []) {
        relationships.push({
          patient_id: patient.id,
          workspace_id: workspaceId,
          provider_id: d.user_id,
          scope: "clinical",
          granted_by: principal.id,
        });
      }
    }

    if (relationships.length) {
      await admin.from("care_relationships").insert(relationships);
    }

    return privateJson({ patient: { ...patient, user_id: patient.user_id ?? patient.id } }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
