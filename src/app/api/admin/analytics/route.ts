import { errorResponse, privateJson } from "@/lib/server/http";
import { getActiveWorkspaceIds, requireAuthContext, requireRole } from "@/lib/server/scope";

const RANGE_DAYS: Record<string, number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
  "1y": 365,
};

const CATEGORY_META: Record<string, { label: string; color: string }> = {
  consultation: { label: "Consultations", color: "#3b82f6" },
  procedure: { label: "Procedures", color: "#8b5cf6" },
  laboratory: { label: "Investigations", color: "#06b6d4" },
  investigation: { label: "Investigations", color: "#06b6d4" },
  diagnostics: { label: "Diagnostics", color: "#0ea5e9" },
  medication: { label: "Medications", color: "#22c55e" },
  equipment: { label: "Equipment", color: "#f59e0b" },
};

export async function GET(request: Request) {
  try {
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["admin"]);

    const workspaces = getActiveWorkspaceIds(principal);
    if (!workspaces.length) {
      return privateJson({
        stats: {
          total_consultations: 0,
          today_consultations: 0,
          active_consultations: 0,
          total_revenue: 0,
          open_safety_alerts: 0,
          safety_compliance_pct: 100,
          icd_coded_pct: 0,
          consent_capture_pct: 0,
          jan_aushadhi_savings: 0,
        },
        monthly_volume: [],
        revenue_breakdown: [],
        safety_alerts_trend: [],
        top_diagnoses: [],
        doctor_performance: [],
      });
    }

    const { searchParams } = new URL(request.url);
    const rangeKey = searchParams.get("range") ?? "1y";
    const days = RANGE_DAYS[rangeKey] ?? 365;
    const cutoffIso = new Date(Date.now() - days * 86_400_000).toISOString();
    const today = new Date().toISOString().split("T")[0];

    const { data: consultations, error: cErr } = await admin
      .from("consultations")
      .select("id,doctor_id,status,started_at,ended_at,consent_recorded")
      .in("workspace_id", workspaces)
      .gte("started_at", cutoffIso)
      .order("started_at", { ascending: true })
      .limit(1000);
    if (cErr) throw cErr;

    const allConsultations = consultations ?? [];
    const consultationIds = allConsultations.map((c) => c.id);

    const totalConsultations = allConsultations.length;
    const todayConsultations = allConsultations.filter((c) => c.started_at >= today).length;
    const activeConsultations = allConsultations.filter((c) => c.status === "active").length;
    const consentedCount = allConsultations.filter((c) => Boolean(c.consent_recorded)).length;

    const monthlyMap = new Map<string, { month: string; consultations: number; revenue: number; sortKey: string }>();
    const consultMonthKey = new Map<string, string>();
    const consultDoctorMap = new Map<string, string>();

    for (const c of allConsultations) {
      const d = new Date(c.started_at);
      const sortKey = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
      const label = d.toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });
      if (!monthlyMap.has(sortKey)) {
        monthlyMap.set(sortKey, { month: label, consultations: 0, revenue: 0, sortKey });
      }
      monthlyMap.get(sortKey)!.consultations += 1;
      consultMonthKey.set(c.id, sortKey);
      consultDoctorMap.set(c.id, c.doctor_id);
    }

    let totalRevenue = 0;
    let openSafetyAlerts = 0;
    let totalAlertsCount = 0;
    let ackedAlertsCount = 0;
    let icdCodedCount = 0;
    let janAushadhiSavings = 0;
    const diagCounts: Record<string, { count: number; icd: string }> = {};
    const categoryTotals: Record<string, { label: string; amount: number; color: string }> = {};
    const safetyMonthly = new Map<string, { month: string; alerts: number; acknowledged: number; sortKey: string }>();
    const doctorRevenue = new Map<string, number>();

    if (consultationIds.length) {
      const [billingRes, emrVersionsRes, emrEntriesRes, safetyRes, rxRes] = await Promise.all([
        admin.from("billing_drafts").select("consultation_id,total,total_paise,line_items").in("consultation_id", consultationIds),
        admin.from("emr_versions").select("consultation_id,snapshot,icd_codes").in("consultation_id", consultationIds),
        admin.from("emr_entries").select("diagnosis").in("consultation_id", consultationIds),
        admin
          .from("safety_alerts")
          .select("id,consultation_id,acknowledged,created_at")
          .in("consultation_id", consultationIds),
        admin.from("prescriptions").select("monthly_savings").in("consultation_id", consultationIds),
      ]);

      for (const b of billingRes.data ?? []) {
        const paise = typeof b.total_paise === "number" ? b.total_paise / 100 : 0;
        const rupees = typeof b.total === "number" ? b.total : Number(b.total ?? 0);
        const amount = paise || rupees || 0;
        totalRevenue += amount;

        const mKey = consultMonthKey.get(b.consultation_id);
        if (mKey && monthlyMap.has(mKey)) {
          monthlyMap.get(mKey)!.revenue += amount;
        }
        const docId = consultDoctorMap.get(b.consultation_id);
        if (docId) {
          doctorRevenue.set(docId, (doctorRevenue.get(docId) ?? 0) + amount);
        }

        if (Array.isArray(b.line_items)) {
          for (const item of b.line_items as Array<{ category?: string; total?: number; fee?: number }>) {
            const rawCat = String(item?.category ?? "consultation").toLowerCase();
            const meta = CATEGORY_META[rawCat] ?? CATEGORY_META.consultation;
            const itemAmt = Number(item?.total ?? item?.fee ?? 0) || 0;
            if (!categoryTotals[meta.label]) {
              categoryTotals[meta.label] = { label: meta.label, amount: 0, color: meta.color };
            }
            categoryTotals[meta.label].amount += itemAmt;
          }
        }
      }

      for (const rx of rxRes.data ?? []) {
        janAushadhiSavings += Number(rx.monthly_savings ?? 0) || 0;
      }

      for (const al of safetyRes.data ?? []) {
        totalAlertsCount += 1;
        if (al.acknowledged) ackedAlertsCount += 1;
        else openSafetyAlerts += 1;

        const d = new Date(al.created_at);
        const sortKey = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
        const label = d.toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });
        if (!safetyMonthly.has(sortKey)) {
          safetyMonthly.set(sortKey, { month: label, alerts: 0, acknowledged: 0, sortKey });
        }
        const entry = safetyMonthly.get(sortKey)!;
        entry.alerts += 1;
        if (al.acknowledged) entry.acknowledged += 1;
      }

      for (const ev of emrVersionsRes.data ?? []) {
        const icds = Array.isArray(ev.icd_codes) ? (ev.icd_codes as Array<{ code?: string }>) : [];
        if (icds.length > 0) icdCodedCount += 1;
        const firstIcd = icds[0]?.code ?? "";
        const snap = ev.snapshot as { diagnosis?: unknown } | null;
        if (Array.isArray(snap?.diagnosis)) {
          for (const d of snap.diagnosis) {
            if (typeof d === "string" && d.trim()) {
              const name = d.trim();
              const prev = diagCounts[name] ?? { count: 0, icd: firstIcd };
              diagCounts[name] = { count: prev.count + 1, icd: prev.icd || firstIcd };
            }
          }
        }
      }

      for (const entry of emrEntriesRes.data ?? []) {
        if (Array.isArray(entry.diagnosis)) {
          for (const d of entry.diagnosis) {
            if (typeof d === "string" && d.trim()) {
              const name = d.trim();
              const prev = diagCounts[name] ?? { count: 0, icd: "" };
              diagCounts[name] = { count: prev.count + 1, icd: prev.icd };
            }
          }
        }
      }
    }

    const totalCategoryAmt = Object.values(categoryTotals).reduce((s, c) => s + c.amount, 0) || 1;
    const revenueBreakdown = Object.values(categoryTotals)
      .sort((a, b) => b.amount - a.amount)
      .map((c) => ({
        name: c.label,
        amount: Math.round(c.amount),
        value: Math.round((c.amount / totalCategoryAmt) * 100),
        color: c.color,
      }));

    const topDiagnoses = Object.entries(diagCounts)
      .sort(([, a], [, b]) => b.count - a.count)
      .slice(0, 8)
      .map(([name, info]) => ({ name, count: info.count, icd: info.icd }));

    const { data: memberships } = await admin
      .from("workspace_memberships")
      .select("user_id")
      .in("workspace_id", workspaces)
      .eq("role", "doctor")
      .eq("status", "active");

    const docIds = [...new Set((memberships ?? []).map((m) => m.user_id))];
    let doctorPerf: Array<{ name: string; department: string | null; consultations: number; avg_duration: string; revenue: number }> = [];
    if (docIds.length) {
      const { data: doctors } = await admin
        .from("users")
        .select("id,name,department")
        .in("id", docIds)
        .eq("role", "doctor");

      doctorPerf = (doctors ?? []).map((doc) => {
        const docConsults = allConsultations.filter((c) => c.doctor_id === doc.id);
        const durations = docConsults
          .filter((c) => c.ended_at)
          .map((c) => (new Date(c.ended_at as string).getTime() - new Date(c.started_at).getTime()) / 60_000)
          .filter((m) => m > 0 && m < 180);
        const avgMin = durations.length ? Math.round(durations.reduce((s, m) => s + m, 0) / durations.length) : 0;
        return {
          name: doc.name,
          department: doc.department ?? null,
          consultations: docConsults.length,
          avg_duration: avgMin ? `${avgMin} min` : "—",
          revenue: Math.round(doctorRevenue.get(doc.id) ?? 0),
        };
      });
    }

    const completedConsults = allConsultations.filter((c) => c.status === "completed").length;
    const safetyCompliancePct = totalAlertsCount > 0 ? Math.round((ackedAlertsCount / totalAlertsCount) * 1000) / 10 : 100;
    const icdCodedPct = completedConsults > 0 ? Math.min(100, Math.round((icdCodedCount / completedConsults) * 1000) / 10) : 0;
    const consentCapturePct = totalConsultations > 0 ? Math.round((consentedCount / totalConsultations) * 1000) / 10 : 0;

    return privateJson({
      stats: {
        total_consultations: totalConsultations,
        today_consultations: todayConsultations,
        active_consultations: activeConsultations,
        total_revenue: Math.round(totalRevenue * 100) / 100,
        open_safety_alerts: openSafetyAlerts,
        safety_compliance_pct: safetyCompliancePct,
        icd_coded_pct: icdCodedPct,
        consent_capture_pct: consentCapturePct,
        jan_aushadhi_savings: Math.round(janAushadhiSavings),
      },
      monthly_volume: [...monthlyMap.values()].sort((a, b) => a.sortKey.localeCompare(b.sortKey)),
      revenue_breakdown: revenueBreakdown,
      safety_alerts_trend: [...safetyMonthly.values()].sort((a, b) => a.sortKey.localeCompare(b.sortKey)),
      top_diagnoses: topDiagnoses,
      doctor_performance: doctorPerf,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
