import { errorResponse, privateJson } from "@/lib/server/http";
import { getActiveWorkspaceIds, requireAuthContext, requireRole } from "@/lib/server/scope";

function computeAge(dob: string | null): number {
  if (!dob) return 0;
  const birth = new Date(dob);
  if (Number.isNaN(birth.getTime())) return 0;
  const now = new Date();
  let age = now.getFullYear() - birth.getFullYear();
  const m = now.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < birth.getDate())) age -= 1;
  return Math.max(age, 0);
}

export async function GET() {
  try {
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["doctor", "admin", "receptionist"]);

    const workspaces = getActiveWorkspaceIds(principal);
    if (!workspaces.length) {
      return privateJson({
        records: [],
        summary: { totalBilled: 0, collected: 0, pending: 0, insuranceCovered: 0 },
      });
    }

    let cQuery = admin
      .from("consultations")
      .select(
        `
        id,patient_id,doctor_id,workspace_id,started_at,consultation_type,duration_sec,
        patients(id,name,dob,gender),
        doctor:users!consultations_doctor_id_fkey(name)
      `
      )
      .in("workspace_id", workspaces)
      .order("started_at", { ascending: false })
      .limit(100);

    if (principal.role === "doctor") {
      cQuery = cQuery.eq("doctor_id", principal.id);
    }

    const { data: visits, error: vErr } = await cQuery;
    if (vErr) throw vErr;

    const visitMap = new Map((visits ?? []).map((v) => [v.id, v]));
    const visitIds = [...visitMap.keys()];
    if (!visitIds.length) {
      return privateJson({
        records: [],
        summary: { totalBilled: 0, collected: 0, pending: 0, insuranceCovered: 0 },
      });
    }

    const { data: drafts, error: bErr } = await admin
      .from("billing_drafts")
      .select("*")
      .in("consultation_id", visitIds)
      .order("created_at", { ascending: false });
    if (bErr) throw bErr;

    const records = (drafts ?? []).map((b) => {
      const visit = visitMap.get(b.consultation_id);
      const patient = visit?.patients as unknown as { id?: string; name?: string; dob?: string | null; gender?: string | null } | null;
      const doctor = visit?.doctor as unknown as { name?: string } | null;

      const total =
        typeof b.total_paise === "number" && b.total_paise > 0
          ? b.total_paise / 100
          : Number(b.total ?? 0);
      const subtotal =
        typeof b.subtotal_paise === "number" && b.subtotal_paise > 0
          ? b.subtotal_paise / 100
          : Number(b.subtotal ?? total);
      const tax =
        typeof b.tax_paise === "number"
          ? b.tax_paise / 100
          : Number(b.tax ?? 0);
      const discount = Number(b.discount ?? 0);
      const insuranceCovered = Number(b.insurance_covered ?? 0);
      const patientPayable =
        typeof b.patient_payable === "number" && b.patient_payable > 0
          ? Number(b.patient_payable)
          : Math.max(0, total - discount - insuranceCovered);

      const rawItems = Array.isArray(b.reviewed_items) && b.reviewed_items.length
        ? b.reviewed_items
        : Array.isArray(b.line_items)
          ? b.line_items
          : [];

      const lineItems = rawItems.map((item: Record<string, unknown>) => {
        const unitPrice =
          typeof item.unitPaise === "number"
            ? item.unitPaise / 100
            : Number(item.unit_price ?? item.unitPrice ?? 0);
        const qty = Number(item.quantity ?? 1);
        const itemTotal =
          typeof item.totalPaise === "number"
            ? item.totalPaise / 100
            : Number(item.total ?? qty * unitPrice);
        return {
          description: String(item.description ?? "Clinical service"),
          category: String(item.category ?? "consultation"),
          quantity: qty,
          unit_price: unitPrice,
          total: itemTotal,
        };
      });

      return {
        id: b.id,
        consultation_id: b.consultation_id,
        patient_name: patient?.name ?? "Patient",
        patient_id: patient?.id ?? visit?.patient_id ?? "",
        patient_age: computeAge(patient?.dob ?? null),
        patient_gender: patient?.gender ?? "Other",
        doctor_name: doctor?.name ?? "Doctor",
        date: visit?.started_at ?? b.created_at,
        consultation_type: visit?.consultation_type ?? "general",
        duration_minutes: visit?.duration_sec ? Math.max(1, Math.round(Number(visit.duration_sec) / 60)) : 15,
        line_items: lineItems,
        subtotal,
        discount,
        tax,
        total,
        insurance: b.insurance_name ?? (b.insurance_eligible ? "Covered" : "Self-pay"),
        insurance_eligible: Boolean(b.insurance_eligible || insuranceCovered > 0),
        insurance_covered: insuranceCovered,
        patient_payable: patientPayable,
        payment_status: b.payment_status ?? (b.status === "finalized" ? "paid" : "pending"),
        payment_method: b.payment_method ?? undefined,
        receipt_no: b.receipt_no ?? `CLQ-${String(b.consultation_id).slice(0, 8).toUpperCase()}`,
      };
    });

    const summary = records.reduce(
      (acc, r) => {
        acc.totalBilled += r.total;
        acc.insuranceCovered += r.insurance_covered;
        if (r.payment_status === "paid") acc.collected += r.patient_payable;
        else acc.pending += r.patient_payable;
        return acc;
      },
      { totalBilled: 0, collected: 0, pending: 0, insuranceCovered: 0 }
    );

    return privateJson({ records, summary });
  } catch (error) {
    return errorResponse(error);
  }
}
