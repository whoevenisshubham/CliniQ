import { z } from "zod";
import { errorResponse, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";
import { parseZod, requireAuthContext, resolveAuthorizedPatient } from "@/lib/server/scope";

const ProfilePatchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  phone: z.string().trim().max(30).optional().nullable(),
  dob: z.string().trim().optional().nullable(),
  gender: z.enum(["M", "F", "Other"]).optional().nullable(),
  blood_group: z.string().trim().max(12).optional().nullable(),
  address: z.string().trim().max(300).optional().nullable(),
  emergency_contact: z
    .union([
      z.string().trim().max(120),
      z.object({
        name: z.string().trim().max(80).default(""),
        relation: z.string().trim().max(40).default(""),
        phone: z.string().trim().max(30).default(""),
      }),
    ])
    .optional()
    .nullable(),
  allergies: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
  chronic_conditions: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
  language_pref: z.enum(["en", "hi", "hinglish"]).optional(),
  consent_update: z
    .object({
      id: z.string().uuid(),
      enabled: z.boolean(),
    })
    .optional(),
});

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { admin, principal } = await requireAuthContext();
    const patient = await resolveAuthorizedPatient(admin, principal, id);

    const [{ data: healthScore }, { data: consents }, { data: userRow }] = await Promise.all([
      admin
        .from("health_scores")
        .select("*")
        .eq("patient_id", patient.id)
        .order("computed_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      admin.from("data_consents").select("*").eq("patient_id", patient.id),
      patient.user_id
        ? admin.from("users").select("email,language_pref").eq("id", patient.user_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    return privateJson({
      profile: {
        ...patient,
        email: userRow?.email ?? null,
        language_pref: userRow?.language_pref ?? "en",
      },
      health_score: healthScore ?? null,
      consents: consents ?? [],
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    requireSameOrigin(request);
    const { id } = await params;
    const { admin, principal } = await requireAuthContext();
    const patient = await resolveAuthorizedPatient(admin, principal, id);
    const input = parseZod(ProfilePatchSchema, await readJson(request));

    const patientUpdate: Record<string, unknown> = {
      account_revision: (typeof patient.account_revision === "number" ? patient.account_revision : 0) + 1,
      updated_at: new Date().toISOString(),
    };
    if (input.name !== undefined) patientUpdate.name = input.name;
    if (input.phone !== undefined) patientUpdate.phone = input.phone;
    if (input.dob !== undefined) patientUpdate.dob = input.dob;
    if (input.gender !== undefined) patientUpdate.gender = input.gender;
    if (input.blood_group !== undefined) patientUpdate.blood_group = input.blood_group;
    if (input.address !== undefined) patientUpdate.address = input.address;
    if (input.emergency_contact !== undefined) patientUpdate.emergency_contact = input.emergency_contact;
    if (input.allergies !== undefined) patientUpdate.allergies = input.allergies;
    if (input.chronic_conditions !== undefined) patientUpdate.chronic_conditions = input.chronic_conditions;

    const { data: updated, error } = await admin
      .from("patients")
      .update(patientUpdate)
      .eq("id", patient.id)
      .select("*")
      .single();
    if (error) throw error;

    if (input.language_pref && patient.user_id) {
      await admin
        .from("users")
        .update({ language_pref: input.language_pref, updated_at: new Date().toISOString() })
        .eq("id", patient.user_id);
    }

    if (input.consent_update) {
      const { error: consentErr } = await admin
        .from("data_consents")
        .update({ enabled: input.consent_update.enabled, updated_at: new Date().toISOString() })
        .eq("id", input.consent_update.id)
        .eq("patient_id", patient.id);
      if (consentErr) throw consentErr;
    }

    return privateJson({ profile: updated });
  } catch (error) {
    return errorResponse(error);
  }
}
