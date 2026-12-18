import { z } from "zod";
import { lookupDrug } from "@/lib/jan-aushadhi";
import { errorResponse, HttpError, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";
import { parseZod, requireAuthContext, resolveAuthorizedPatient, UUID_REGEX } from "@/lib/server/scope";

const AdherenceSchema = z.object({
  prescriptionId: z.string().regex(UUID_REGEX),
  action: z.enum(["taken", "missed"]),
});

function buildLast14Days(events: Array<{ scheduled_at: string; status: string }>) {
  const byDay = new Map<string, string>();
  for (const ev of events) {
    const day = ev.scheduled_at.slice(0, 10);
    byDay.set(day, ev.status);
  }
  const days: Array<{ date: string; status: "taken" | "missed" | "unlogged" }> = [];
  for (let offset = 13; offset >= 0; offset--) {
    const iso = new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);
    const st = byDay.get(iso);
    days.push({
      date: iso,
      status: st === "taken" ? "taken" : st === "missed" ? "missed" : "unlogged",
    });
  }
  return days;
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { admin, principal } = await requireAuthContext();
    const patient = await resolveAuthorizedPatient(admin, principal, id);

    let query = admin
      .from("prescriptions")
      .select(
        `
        *,
        doctor:users!prescriptions_doctor_id_fkey (name)
      `
      )
      .eq("patient_id", patient.id)
      .order("prescribed_at", { ascending: false })
      .limit(100);

    if (principal.role === "patient") {
      query = query.not("approved_emr_version_id", "is", null);
    }

    const [{ data: rxRows, error }, { data: adherenceRows }] = await Promise.all([
      query,
      admin
        .from("adherence_events")
        .select("prescription_id,scheduled_at,status")
        .eq("patient_id", patient.id)
        .order("scheduled_at", { ascending: true })
        .limit(800),
    ]);
    if (error) throw error;

    const adherenceMap = new Map<string, { taken: number; total: number; events: Array<{ scheduled_at: string; status: string }> }>();
    for (const ev of adherenceRows ?? []) {
      const stats = adherenceMap.get(ev.prescription_id) ?? { taken: 0, total: 0, events: [] };
      if (ev.status === "taken" || ev.status === "missed") {
        stats.total += 1;
        if (ev.status === "taken") stats.taken += 1;
      }
      stats.events.push({ scheduled_at: ev.scheduled_at, status: ev.status });
      adherenceMap.set(ev.prescription_id, stats);
    }

    const prescriptions = (rxRows ?? []).map((rx) => {
      const jan = lookupDrug(rx.medication_name);
      const entry = jan.found ? jan.entry : undefined;
      const adh = adherenceMap.get(rx.id);
      const adherencePercent = adh && adh.total > 0 ? Math.round((adh.taken / adh.total) * 100) : null;

      return {
        ...rx,
        generic_name: rx.generic_name ?? entry?.molecule ?? null,
        brand_name: rx.brand_name ?? jan.brand_matched ?? entry?.brand_examples?.[0] ?? null,
        brand_price: rx.brand_price ?? entry?.brand_price_per_unit ?? null,
        generic_price: rx.generic_price ?? entry?.generic_price_per_unit ?? null,
        jan_aushadhi_available: rx.jan_aushadhi_available ?? Boolean(entry),
        jan_aushadhi_price: rx.jan_aushadhi_price ?? entry?.jan_aushadhi_price_per_unit ?? null,
        jan_aushadhi_store: rx.jan_aushadhi_store ?? jan.nearest_store?.name ?? (entry ? "PM Janaushadhi Kendra" : null),
        adherence_percent: adherencePercent,
        adherence_history: buildLast14Days(adh?.events ?? []),
      };
    });

    return privateJson({ prescriptions });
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
    const input = parseZod(AdherenceSchema, await readJson(request));

    const { data: rx } = await admin
      .from("prescriptions")
      .select("id,patient_id")
      .eq("id", input.prescriptionId)
      .eq("patient_id", patient.id)
      .maybeSingle();

    if (!rx) throw new HttpError(404, "NOT_FOUND", "Prescription not found.");

    // Ensure a schedule row exists (FK requirement for adherence_events)
    const todayDate = new Date().toISOString().slice(0, 10);
    const endDate = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

    let { data: sched } = await admin
      .from("medication_schedules")
      .select("id")
      .eq("prescription_id", rx.id)
      .maybeSingle();

    if (!sched) {
      const createdSched = await admin
        .from("medication_schedules")
        .insert({
          patient_id: patient.id,
          prescription_id: rx.id,
          local_times: ["08:00"],
          time_zone: "Asia/Kolkata",
          starts_on: todayDate,
          ends_on: endDate,
          enabled: true,
          created_by: principal.id,
          materialized_through: todayDate,
        })
        .select("id")
        .single();
      if (createdSched.error) throw createdSched.error;
      sched = createdSched.data;
    }

    const scheduledAt = `${todayDate}T08:00:00+05:30`;
    const { error: upsertErr } = await admin.from("adherence_events").upsert(
      {
        patient_id: patient.id,
        prescription_id: rx.id,
        schedule_id: sched.id,
        scheduled_at: scheduledAt,
        status: input.action,
        reported_by: principal.id,
        reported_at: new Date().toISOString(),
      },
      { onConflict: "prescription_id,scheduled_at" }
    );
    if (upsertErr) throw upsertErr;

    const { data: events } = await admin
      .from("adherence_events")
      .select("scheduled_at,status")
      .eq("prescription_id", rx.id)
      .order("scheduled_at", { ascending: true });

    const logged = (events ?? []).filter((e) => e.status === "taken" || e.status === "missed");
    const takenCount = logged.filter((e) => e.status === "taken").length;
    const adherencePercent = logged.length > 0 ? Math.round((takenCount / logged.length) * 100) : 100;

    return privateJson({
      prescription_id: rx.id,
      adherence_percent: adherencePercent,
      adherence_history: buildLast14Days(events ?? []),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
