import { lookupDrug } from "@/lib/jan-aushadhi";
import { errorResponse, privateJson } from "@/lib/server/http";
import { requireAuthContext, resolveAuthorizedPatient } from "@/lib/server/scope";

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
        .select("prescription_id,status")
        .eq("patient_id", patient.id)
        .limit(500),
    ]);
    if (error) throw error;

    const adherenceMap = new Map<string, { taken: number; total: number }>();
    for (const ev of adherenceRows ?? []) {
      const stats = adherenceMap.get(ev.prescription_id) ?? { taken: 0, total: 0 };
      if (ev.status === "taken" || ev.status === "missed") {
        stats.total += 1;
        if (ev.status === "taken") stats.taken += 1;
      }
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
      };
    });

    return privateJson({ prescriptions });
  } catch (error) {
    return errorResponse(error);
  }
}
