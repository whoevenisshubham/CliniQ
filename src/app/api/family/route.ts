import { z } from "zod";
import { errorResponse, HttpError, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";
import { parseZod, requireAuthContext, resolveAuthorizedPatient, UUID_REGEX } from "@/lib/server/scope";

const FamilyCreateSchema = z.object({
  patient_id: z.string().regex(UUID_REGEX),
  name: z.string().trim().min(1).max(120),
  relation: z.string().trim().min(1).max(80),
  age: z.number().int().min(0).max(130).optional().nullable(),
  gender: z.enum(["M", "F"]).optional().nullable(),
  conditions: z.array(z.string().trim().min(1).max(120)).max(20).default([]),
  deceased: z.boolean().default(false),
  is_patient: z.boolean().default(false),
  parent_id: z.string().regex(UUID_REGEX).optional().nullable(),
  generation: z.number().int().min(0).max(10).default(0),
});

const FamilyPatchSchema = z.object({
  id: z.string().regex(UUID_REGEX),
  patient_id: z.string().regex(UUID_REGEX),
  name: z.string().trim().min(1).max(120).optional(),
  relation: z.string().trim().min(1).max(80).optional(),
  age: z.number().int().min(0).max(130).optional().nullable(),
  gender: z.enum(["M", "F"]).optional().nullable(),
  conditions: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
  deceased: z.boolean().optional(),
  parent_id: z.string().regex(UUID_REGEX).optional().nullable(),
  generation: z.number().int().min(0).max(10).optional(),
});

export async function GET(request: Request) {
  try {
    const { admin, principal } = await requireAuthContext();
    const { searchParams } = new URL(request.url);
    const patientId = searchParams.get("patient_id") ?? principal.id;

    const patient = await resolveAuthorizedPatient(admin, principal, patientId);
    const { data, error } = await admin
      .from("family_members")
      .select("*")
      .eq("patient_id", patient.id)
      .is("archived_at", null)
      .order("generation", { ascending: true })
      .order("created_at", { ascending: true })
      .limit(100);
    if (error) throw error;

    return privateJson({ members: data ?? [] });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { admin, principal } = await requireAuthContext();
    const input = parseZod(FamilyCreateSchema, await readJson(request));
    const patient = await resolveAuthorizedPatient(admin, principal, input.patient_id);

    const { data, error } = await admin
      .from("family_members")
      .insert({
        patient_id: patient.id,
        name: input.name,
        relation: input.relation,
        age: input.age ?? null,
        gender: input.gender ?? null,
        conditions: input.conditions,
        deceased: input.deceased,
        is_patient: input.is_patient,
        parent_id: input.parent_id ?? null,
        generation: input.generation,
      })
      .select("*")
      .single();

    if (error) {
      if (error.message.includes("FAMILY_CYCLE_OR_DEPTH") || error.message.includes("INVALID_PARENT")) {
        throw new HttpError(422, "INVALID_FAMILY_TREE", "Invalid or cyclic parent link in family tree.");
      }
      throw error;
    }

    return privateJson({ member: data }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    requireSameOrigin(request);
    const { admin, principal } = await requireAuthContext();
    const input = parseZod(FamilyPatchSchema, await readJson(request));
    const patient = await resolveAuthorizedPatient(admin, principal, input.patient_id);

    const update: Record<string, unknown> = {};
    if (input.name !== undefined) update.name = input.name;
    if (input.relation !== undefined) update.relation = input.relation;
    if (input.age !== undefined) update.age = input.age;
    if (input.gender !== undefined) update.gender = input.gender;
    if (input.conditions !== undefined) update.conditions = input.conditions;
    if (input.deceased !== undefined) update.deceased = input.deceased;
    if (input.parent_id !== undefined) update.parent_id = input.parent_id;
    if (input.generation !== undefined) update.generation = input.generation;

    const { data, error } = await admin
      .from("family_members")
      .update(update)
      .eq("id", input.id)
      .eq("patient_id", patient.id)
      .is("archived_at", null)
      .select("*")
      .single();

    if (error) {
      if (error.message.includes("FAMILY_CYCLE_OR_DEPTH") || error.message.includes("INVALID_PARENT")) {
        throw new HttpError(422, "INVALID_FAMILY_TREE", "Invalid or cyclic parent link in family tree.");
      }
      throw error;
    }

    return privateJson({ member: data });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request) {
  try {
    requireSameOrigin(request);
    const { admin, principal } = await requireAuthContext();
    const { searchParams } = new URL(request.url);
    const memberId = searchParams.get("id");
    const patientId = searchParams.get("patient_id") ?? principal.id;

    if (!memberId || !UUID_REGEX.test(memberId)) {
      throw new HttpError(400, "INVALID_ID", "Valid family member id is required.");
    }

    const patient = await resolveAuthorizedPatient(admin, principal, patientId);

    const { data: children } = await admin
      .from("family_members")
      .select("id")
      .eq("patient_id", patient.id)
      .eq("parent_id", memberId)
      .is("archived_at", null)
      .limit(1);

    if (children?.length) {
      throw new HttpError(409, "HAS_ACTIVE_CHILDREN", "Archive or reparent child family entries first.");
    }

    const { error } = await admin
      .from("family_members")
      .update({ archived_at: new Date().toISOString() })
      .eq("id", memberId)
      .eq("patient_id", patient.id);
    if (error) throw error;

    return privateJson({ ok: true, archived: memberId });
  } catch (error) {
    return errorResponse(error);
  }
}
