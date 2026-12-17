import { z } from "zod";
import { errorResponse, HttpError, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";
import {
  getActiveWorkspaceIds,
  parseZod,
  requireAuthContext,
  resolveAuthorizedPatient,
  UUID_REGEX,
} from "@/lib/server/scope";
import { broadcastQueueChange } from "@/lib/server/realtime/queue-broadcast";

const CreateAppointmentSchema = z.object({
  doctor_id: z.string().regex(UUID_REGEX),
  slot_id: z.string().regex(UUID_REGEX).optional().nullable(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time_slot: z.string().trim().min(1).max(30),
  type: z.enum(["general", "followup", "emergency", "teleconsult"]).default("general"),
  mode: z.enum(["in-person", "teleconsult"]).default("in-person"),
  reason: z.string().trim().max(500).optional().nullable(),
});

const PatchAppointmentSchema = z.object({
  appointment_id: z.string().regex(UUID_REGEX),
  status: z.enum(["confirmed", "cancelled", "completed", "no-show"]).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  time_slot: z.string().trim().min(1).max(30).optional(),
});

function todayIstDate(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { admin, principal } = await requireAuthContext();
    const patient = await resolveAuthorizedPatient(admin, principal, id);
    const today = todayIstDate();

    const [{ data: upcoming }, { data: past }, { data: activeQueue }, { data: rels }] = await Promise.all([
      admin
        .from("appointments")
        .select("*, doctor:users!appointments_doctor_id_fkey (name,department)")
        .eq("patient_id", patient.id)
        .gte("date", today)
        .eq("status", "confirmed")
        .order("date", { ascending: true }),
      admin
        .from("appointments")
        .select("*, doctor:users!appointments_doctor_id_fkey (name,department)")
        .eq("patient_id", patient.id)
        .or(`date.lt.${today},status.eq.completed,status.eq.cancelled`)
        .order("date", { ascending: false })
        .limit(10),
      admin
        .from("patient_queue")
        .select("id,queue_number,status,priority,doctor_name,workspace_id,service_date,consultation_ref")
        .or(`patient_ref.eq.${patient.id},patient_id.eq.${patient.id}`)
        .or(`service_date.eq.${today},created_at.gte.${new Date(Date.now() - 24 * 3600_000).toISOString()}`)
        .in("status", ["waiting", "in-consultation"])
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      admin
        .from("care_relationships")
        .select("provider_id,workspace_id")
        .eq("patient_id", patient.id)
        .is("revoked_at", null),
    ]);

    const workspaceIds = [...new Set([
      ...(rels ?? []).map((r) => r.workspace_id).filter(Boolean),
      ...getActiveWorkspaceIds(principal),
    ])];
    let doctors: Array<{ id: string; name: string; department: string | null }> = [];
    if (workspaceIds.length > 0) {
      const { data: memberships } = await admin
        .from("workspace_memberships")
        .select("user_id")
        .in("workspace_id", workspaceIds)
        .eq("role", "doctor")
        .eq("status", "active");
      const docIds = [...new Set([
        ...(rels ?? []).map((r) => r.provider_id).filter(Boolean),
        ...(memberships ?? []).map((m) => m.user_id).filter(Boolean),
      ])];
      if (docIds.length > 0) {
        const { data: docRows } = await admin
          .from("users")
          .select("id,name,department")
          .in("id", docIds)
          .eq("role", "doctor")
          .eq("is_active", true)
          .order("name");
        doctors = docRows ?? [];
      }
    }

    return privateJson({
      upcoming: upcoming ?? [],
      past: past ?? [],
      queue_position: activeQueue ?? null,
      doctors,
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    requireSameOrigin(request);
    const { id } = await params;
    const { admin, principal } = await requireAuthContext();
    const patient = await resolveAuthorizedPatient(admin, principal, id);
    const input = parseZod(CreateAppointmentSchema, await readJson(request));

    const { data: rel } = await admin
      .from("care_relationships")
      .select("workspace_id")
      .eq("patient_id", patient.id)
      .eq("provider_id", input.doctor_id)
      .eq("scope", "clinical")
      .is("revoked_at", null)
      .limit(1)
      .maybeSingle();

    const workspaceId = rel?.workspace_id ?? getActiveWorkspaceIds(principal)[0] ?? null;
    if (!rel && principal.role === "patient") {
      throw new HttpError(403, "CARE_RELATIONSHIP_REQUIRED", "No active clinical relationship with the selected doctor.");
    }

    if (input.slot_id) {
      const { data: slot } = await admin
        .from("availability_slots")
        .select("id,status,provider_id")
        .eq("id", input.slot_id)
        .maybeSingle();
      if (!slot || slot.status !== "open" || slot.provider_id !== input.doctor_id) {
        throw new HttpError(409, "SLOT_UNAVAILABLE", "Selected slot is no longer open.");
      }
    }

    const { data: appointment, error } = await admin
      .from("appointments")
      .insert({
        patient_id: patient.id,
        doctor_id: input.doctor_id,
        workspace_id: workspaceId,
        slot_id: input.slot_id ?? null,
        date: input.date,
        time_slot: input.time_slot,
        type: input.type,
        mode: input.mode,
        reason: input.reason ?? null,
        status: "confirmed",
      })
      .select("*, doctor:users!appointments_doctor_id_fkey (name,department)")
      .single();

    if (error) {
      if (error.code === "23505") throw new HttpError(409, "SLOT_TAKEN", "Selected slot is already booked.");
      throw error;
    }

    await broadcastQueueChange(workspaceId, {
      type: "queue_updated",
      status: "confirmed",
    });

    return privateJson({ appointment }, 201);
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
    const input = parseZod(PatchAppointmentSchema, await readJson(request));

    const { data: existing } = await admin
      .from("appointments")
      .select("id,patient_id,workspace_id,revision")
      .eq("id", input.appointment_id)
      .eq("patient_id", patient.id)
      .maybeSingle();
    if (!existing) throw new HttpError(404, "NOT_FOUND", "Appointment not found.");

    const update: Record<string, unknown> = {
      revision: (typeof existing.revision === "number" ? existing.revision : 0) + 1,
    };
    if (input.status) update.status = input.status;
    if (input.date) update.date = input.date;
    if (input.time_slot) update.time_slot = input.time_slot;

    const { data: appointment, error } = await admin
      .from("appointments")
      .update(update)
      .eq("id", existing.id)
      .select("*")
      .single();
    if (error) throw error;

    await broadcastQueueChange(existing.workspace_id, {
      type: "queue_updated",
      status: appointment.status,
    });

    return privateJson({ appointment });
  } catch (error) {
    return errorResponse(error);
  }
}
