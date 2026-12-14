import { z } from "zod";
import { errorResponse, HttpError, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";
import { getActiveWorkspaceIds, parseZod, requireAuthContext, requireRole, UUID_REGEX } from "@/lib/server/scope";

const CreateMemberSchema = z.object({
  email: z.string().trim().email().max(254),
  name: z.string().trim().min(1).max(120),
  role: z.enum(["doctor", "receptionist", "admin", "nurse", "research", "patient"]),
  phone: z.string().trim().max(30).optional().nullable(),
  department: z.string().trim().max(120).optional().nullable(),
  workspaceId: z.string().regex(UUID_REGEX).optional(),
});

const PatchMemberSchema = z.object({
  userId: z.string().regex(UUID_REGEX),
  workspaceId: z.string().regex(UUID_REGEX).optional(),
  status: z.enum(["active", "inactive"]),
});

export async function GET(request: Request) {
  try {
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["admin"]);

    const workspaces = getActiveWorkspaceIds(principal);
    if (!workspaces.length) return privateJson({ users: [] });

    const { searchParams } = new URL(request.url);
    const roleFilter = searchParams.get("role");

    const [{ data: memberships, error: memErr }, { data: careRels }] = await Promise.all([
      admin
        .from("workspace_memberships")
        .select("workspace_id,user_id,role,status")
        .in("workspace_id", workspaces),
      admin
        .from("care_relationships")
        .select("patient_id,patients!inner(user_id)")
        .in("workspace_id", workspaces)
        .is("revoked_at", null),
    ]);
    if (memErr) throw memErr;

    const staffIds = (memberships ?? []).map((m) => m.user_id);
    const patientUserIds = (careRels ?? [])
      .map((r) => (r.patients as unknown as { user_id?: string | null } | null)?.user_id)
      .filter((id): id is string => typeof id === "string");

    const scopedUserIds = [...new Set([...staffIds, ...patientUserIds])];
    if (!scopedUserIds.length) return privateJson({ users: [] });

    let query = admin
      .from("users")
      .select("id,email,role,name,phone,language_pref,department,is_active,is_demo,created_at,updated_at")
      .in("id", scopedUserIds)
      .order("created_at", { ascending: false });

    if (roleFilter && ["doctor", "patient", "nurse", "admin", "research", "receptionist"].includes(roleFilter)) {
      query = query.eq("role", roleFilter);
    }

    const { data, error } = await query;
    if (error) throw error;

    const statusByUser = new Map((memberships ?? []).map((m) => [m.user_id, m.status]));
    const users = (data ?? []).map((u) => ({
      ...u,
      membership_status: statusByUser.get(u.id) ?? (u.is_active ? "active" : "inactive"),
    }));

    return privateJson({ users });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["admin"]);

    const workspaces = getActiveWorkspaceIds(principal);
    const input = parseZod(CreateMemberSchema, await readJson(request));
    const targetWorkspace = input.workspaceId ?? workspaces[0];
    if (!targetWorkspace || !workspaces.includes(targetWorkspace)) {
      throw new HttpError(403, "FORBIDDEN", "Target workspace is outside your admin scope.");
    }

    const { data: user, error: insErr } = await admin
      .from("users")
      .insert({
        email: input.email.toLowerCase(),
        name: input.name,
        role: input.role,
        phone: input.phone ?? null,
        department: input.department ?? null,
        is_active: true,
      })
      .select("id,email,role,name,phone,department,is_active,created_at,updated_at")
      .single();

    if (insErr) {
      if (insErr.code === "23505") throw new HttpError(409, "USER_EXISTS", "A user with this email already exists.");
      throw insErr;
    }

    if (input.role !== "patient") {
      const { error: memUpsertErr } = await admin.from("workspace_memberships").upsert({
        workspace_id: targetWorkspace,
        user_id: user.id,
        role: input.role,
        status: "active",
      });
      if (memUpsertErr) throw memUpsertErr;
    } else {
      const { data: createdPatient, error: patInsErr } = await admin
        .from("patients")
        .insert({
          user_id: user.id,
          name: input.name,
          phone: input.phone ?? null,
        })
        .select("id")
        .single();
      if (patInsErr || !createdPatient) throw patInsErr ?? new Error("Failed to create patient record.");

      const { data: activeDoctors, error: docLookupErr } = await admin
        .from("workspace_memberships")
        .select("user_id")
        .eq("workspace_id", targetWorkspace)
        .eq("role", "doctor")
        .eq("status", "active")
        .limit(25);
      if (docLookupErr) throw docLookupErr;

      if (activeDoctors?.length) {
        const { error: relErr } = await admin.from("care_relationships").insert(
          activeDoctors.map((doc) => ({
            patient_id: createdPatient.id,
            workspace_id: targetWorkspace,
            provider_id: doc.user_id,
            scope: "clinical",
            granted_by: principal.id,
          }))
        );
        if (relErr) throw relErr;
      }
    }

    return privateJson({ user }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    requireSameOrigin(request);
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["admin"]);

    const workspaces = getActiveWorkspaceIds(principal);
    const input = parseZod(PatchMemberSchema, await readJson(request));
    const targetWorkspace = input.workspaceId ?? workspaces[0];
    if (!targetWorkspace || !workspaces.includes(targetWorkspace)) {
      throw new HttpError(403, "FORBIDDEN", "Target workspace is outside your admin scope.");
    }

    if (input.userId === principal.id && input.status === "inactive") {
      throw new HttpError(400, "SELF_DEACTIVATION_FORBIDDEN", "Administrators cannot deactivate their own account.");
    }

    const { data: membership } = await admin
      .from("workspace_memberships")
      .select("workspace_id,user_id,status")
      .eq("workspace_id", targetWorkspace)
      .eq("user_id", input.userId)
      .maybeSingle();

    if (!membership) {
      throw new HttpError(404, "NOT_FOUND", "Workspace member not found.");
    }

    const [{ error: memErr }, { error: usrErr }] = await Promise.all([
      admin
        .from("workspace_memberships")
        .update({ status: input.status })
        .eq("workspace_id", targetWorkspace)
        .eq("user_id", input.userId),
      admin
        .from("users")
        .update({ is_active: input.status === "active", updated_at: new Date().toISOString() })
        .eq("id", input.userId),
    ]);

    if (memErr || usrErr) throw memErr || usrErr;

    return privateJson({ ok: true, userId: input.userId, status: input.status });
  } catch (error) {
    return errorResponse(error);
  }
}
