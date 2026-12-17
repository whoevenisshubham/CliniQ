import { z } from "zod";
import { errorResponse, HttpError, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";
import {
  getActiveWorkspaceIds,
  parseZod,
  requireAuthContext,
  requireRole,
  resolveActiveWorkspaceId,
  UUID_REGEX,
} from "@/lib/server/scope";
import { broadcastQueueChange } from "@/lib/server/realtime/queue-broadcast";

const QueuePostSchema = z.object({
  patient_id: z.string().min(1),
  patient_name: z.string().trim().min(1).max(120),
  doctor_id: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().regex(UUID_REGEX).optional().nullable()
  ),
  doctor_name: z.string().trim().max(120).optional().nullable(),
  priority: z.enum(["normal", "urgent", "emergency"]).default("normal"),
  reason: z.string().trim().max(500).default(""),
  visit_type: z.enum(["walk-in", "appointment", "emergency", "referral"]).default("walk-in"),
  workspace_id: z.string().regex(UUID_REGEX).optional(),
});

const FlatOrTypedVitalsSchema = z.record(
  z.string(),
  z.union([
    z.number().finite(),
    z.object({
      value: z.number().finite(),
      unit: z.string().trim().min(1).max(20),
    }),
  ])
);

const QueuePatchSchema = z.object({
  id: z.string().regex(UUID_REGEX).optional(),
  consultation_id: z.string().regex(UUID_REGEX).optional(),
  status: z.enum(["waiting", "in-consultation", "completed", "no-show", "cancelled"]).optional(),
  vitals_recorded: FlatOrTypedVitalsSchema.optional(),
  correction_reason: z.string().trim().max(500).optional(),
});

function normalizeQueueVitals(input: Record<string, number | { value: number; unit: string }>) {
  const flat: Record<string, number> = {};
  const typed: Record<string, { value: number; unit: string }> = {};

  const num = (key: string): number | null => {
    const val = input[key];
    if (typeof val === "number" && Number.isFinite(val)) return val;
    if (val && typeof val === "object" && typeof val.value === "number" && Number.isFinite(val.value)) return val.value;
    return null;
  };

  const sys = num("bp_systolic") ?? num("systolic");
  if (sys !== null && sys >= 30 && sys <= 300) {
    flat.bp_systolic = sys;
    typed.systolic = { value: sys, unit: "mmHg" };
  }
  const dia = num("bp_diastolic") ?? num("diastolic");
  if (dia !== null && dia >= 10 && dia <= 200) {
    flat.bp_diastolic = dia;
    typed.diastolic = { value: dia, unit: "mmHg" };
  }
  const hr = num("heart_rate") ?? num("pulse");
  if (hr !== null && hr >= 10 && hr <= 300) {
    flat.heart_rate = hr;
    typed.pulse = { value: hr, unit: "bpm" };
  }
  const rawTemp = num("temperature");
  if (rawTemp !== null) {
    const celsius = rawTemp > 50 ? Math.round(((rawTemp - 32) * 5) / 9 * 10) / 10 : rawTemp;
    if (celsius >= 25 && celsius <= 45) {
      flat.temperature = celsius;
      typed.temperature = { value: celsius, unit: "°C" };
    }
  }
  const spo2 = num("spo2");
  if (spo2 !== null && spo2 >= 0 && spo2 <= 100) {
    flat.spo2 = spo2;
    typed.spo2 = { value: spo2, unit: "%" };
  }
  const weight = num("weight");
  if (weight !== null && weight >= 0.1 && weight <= 500) {
    flat.weight = weight;
    typed.weight = { value: weight, unit: "kg" };
  }
  const height = num("height");
  if (height !== null && height >= 20 && height <= 300) {
    flat.height = height;
  }

  return { flat, typed };
}

function todayIstDate(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

export async function GET(request: Request) {
  try {
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["doctor", "receptionist", "admin"]);

    const workspaces = getActiveWorkspaceIds(principal);
    if (!workspaces.length) return privateJson({ queue: [], doctors: [] });

    const { searchParams } = new URL(request.url);
    const doctorId = searchParams.get("doctor_id");
    const status = searchParams.get("status");
    const includeDoctors = searchParams.get("include") === "doctors";

    const today = todayIstDate();
    let query = admin
      .from("patient_queue")
      .select("*")
      .in("workspace_id", workspaces)
      .or(`service_date.eq.${today},created_at.gte.${today}T00:00:00Z`)
      .order("queue_number", { ascending: true });

    if (principal.role === "doctor") {
      query = query.or(`doctor_ref.eq.${principal.id},doctor_id.eq.${principal.id}`);
    } else if (doctorId) {
      query = query.or(`doctor_ref.eq.${doctorId},doctor_id.eq.${doctorId}`);
    }
    if (status) query = query.eq("status", status);

    const { data: queue, error } = await query;
    if (error) throw error;

    let doctors: Array<{ id: string; name: string; department: string | null }> = [];
    if (includeDoctors) {
      const { data: mems } = await admin
        .from("workspace_memberships")
        .select("user_id")
        .in("workspace_id", workspaces)
        .eq("role", "doctor")
        .eq("status", "active");
      const docIds = [...new Set((mems ?? []).map((m) => m.user_id))];
      if (docIds.length) {
        const { data: docRows } = await admin
          .from("users")
          .select("id,name,department")
          .in("id", docIds)
          .eq("is_active", true)
          .order("name");
        doctors = (docRows ?? []).map((d) => ({ id: d.id, name: d.name, department: d.department ?? null }));
      }
    }

    return privateJson(includeDoctors ? { queue: queue ?? [], doctors } : { queue: queue ?? [] });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["receptionist", "doctor", "admin"]);

    const input = parseZod(QueuePostSchema, await readJson(request));
    const workspaceId = resolveActiveWorkspaceId(principal, input.workspace_id);

    // Resolve patient_ref by patients.id or patients.user_id
    let patientRow: { id: string; name: string } | null = null;
    if (UUID_REGEX.test(input.patient_id)) {
      const { data: byId } = await admin
        .from("patients")
        .select("id,name")
        .or(`id.eq.${input.patient_id},user_id.eq.${input.patient_id}`)
        .limit(1)
        .maybeSingle();
      patientRow = byId;
    }
    if (!patientRow) throw new HttpError(404, "NOT_FOUND", "Patient record not found.");

    // Resolve doctor_ref (requested doctor or first active workspace doctor)
    let doctorId = input.doctor_id ?? null;
    let doctorName = input.doctor_name ?? "";
    if (doctorId) {
      const { data: doc } = await admin
        .from("users")
        .select("id,name")
        .eq("id", doctorId)
        .eq("role", "doctor")
        .maybeSingle();
      if (!doc) throw new HttpError(404, "NOT_FOUND", "Assigned doctor not found.");
      doctorName = doc.name;
    } else {
      const { data: mem } = await admin
        .from("workspace_memberships")
        .select("user_id,users!inner(id,name)")
        .eq("workspace_id", workspaceId)
        .eq("role", "doctor")
        .eq("status", "active")
        .limit(1)
        .maybeSingle();
      if (mem) {
        const u = mem.users as unknown as { id: string; name: string };
        doctorId = u.id;
        doctorName = u.name;
      }
    }

    if (doctorId) {
      await admin
        .from("care_relationships")
        .upsert(
          {
            patient_id: patientRow.id,
            workspace_id: workspaceId,
            provider_id: doctorId,
            scope: "clinical",
            granted_by: principal.id,
          },
          { onConflict: "patient_id,workspace_id,provider_id,scope", ignoreDuplicates: true }
        );
    }

    const today = todayIstDate();
    const { data: existing } = await admin
      .from("patient_queue")
      .select("queue_number")
      .eq("workspace_id", workspaceId)
      .eq("service_date", today)
      .order("queue_number", { ascending: false })
      .limit(1);

    const nextNumber = (existing?.[0]?.queue_number ?? 0) + 1;

    const { data: entry, error } = await admin
      .from("patient_queue")
      .insert({
        patient_id: patientRow.id,
        patient_ref: patientRow.id,
        patient_name: patientRow.name,
        doctor_id: doctorId ?? "",
        doctor_ref: doctorId,
        doctor_name: doctorName,
        workspace_id: workspaceId,
        service_date: today,
        queue_number: nextNumber,
        priority: input.priority,
        reason: input.reason,
        visit_type: input.visit_type,
        registered_by: principal.id,
        status: "waiting",
      })
      .select("*")
      .single();

    if (error) {
      if (error.code === "23505") {
        throw new HttpError(409, "ALREADY_QUEUED", "Patient is already in today's active queue for this clinician.");
      }
      throw error;
    }

    await broadcastQueueChange(workspaceId, {
      type: "intake_created",
      queueId: entry.id,
      status: entry.status,
      priority: entry.priority,
    });

    return privateJson({ entry }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    requireSameOrigin(request);
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["receptionist", "doctor"]);

    const workspaces = getActiveWorkspaceIds(principal);
    const input = parseZod(QueuePatchSchema, await readJson(request));
    if (!input.id && !input.consultation_id) {
      throw new HttpError(400, "INVALID_INPUT", "id or consultation_id is required.");
    }

    let lookup = admin.from("patient_queue").select("*").in("workspace_id", workspaces);
    if (input.id) lookup = lookup.eq("id", input.id);
    else if (input.consultation_id) {
      lookup = lookup.or(`consultation_ref.eq.${input.consultation_id},consultation_id.eq.${input.consultation_id}`);
    }

    const { data: current, error: findErr } = await lookup.maybeSingle();
    if (findErr || !current) throw new HttpError(404, "NOT_FOUND", "Queue entry not found.");

    const update: Record<string, unknown> = {
      revision: (typeof current.revision === "number" ? current.revision : 0) + 1,
    };

    if (input.status) {
      if (input.status === "in-consultation" && principal.role !== "doctor") {
        throw new HttpError(403, "PROVIDER_REQUIRED", "Only a clinician can start a consultation.");
      }
      update.status = input.status;
      if (input.status === "in-consultation") update.start_time = new Date().toISOString();
      if (input.status === "completed") update.end_time = new Date().toISOString();
    }

    if (input.consultation_id) {
      update.consultation_id = input.consultation_id;
      update.consultation_ref = input.consultation_id;
    }

    let normalizedTyped: Record<string, { value: number; unit: string }> | null = null;
    if (input.vitals_recorded && Object.keys(input.vitals_recorded).length > 0) {
      const { flat, typed } = normalizeQueueVitals(input.vitals_recorded);
      if (Object.keys(typed).length === 0) {
        throw new HttpError(422, "INVALID_VITALS", "No valid vital measurements provided.");
      }
      update.vitals_recorded = { ...typed, ...flat };
      normalizedTyped = typed;
    }

    const { data: updated, error: updErr } = await admin
      .from("patient_queue")
      .update(update)
      .eq("id", current.id)
      .select("*")
      .single();
    if (updErr) throw updErr;

    if (normalizedTyped) {
      const { data: lastEv } = await admin
        .from("queue_vital_events")
        .select("revision")
        .eq("queue_id", current.id)
        .order("revision", { ascending: false })
        .limit(1)
        .maybeSingle();
      const nextVitalRev = (lastEv?.revision ?? 0) + 1;
      await admin.from("queue_vital_events").insert({
        queue_id: current.id,
        actor_id: principal.id,
        observed_at: new Date().toISOString(),
        revision: nextVitalRev,
        measurements: normalizedTyped,
        correction_reason: input.correction_reason ?? null,
      });
    }

    const eventType =
      input.status === "in-consultation"
        ? "consultation_started"
        : input.status === "completed"
          ? "consultation_completed"
          : normalizedTyped
            ? "vitals_updated"
            : "queue_updated";

    await broadcastQueueChange(updated.workspace_id, {
      type: eventType,
      queueId: updated.id,
      status: updated.status,
      priority: updated.priority,
    });

    return privateJson({ entry: updated });
  } catch (error) {
    return errorResponse(error);
  }
}
