import { errorResponse, privateJson } from "@/lib/server/http";
import { getActiveWorkspaceIds, requireAuthContext, requireRole } from "@/lib/server/scope";

export async function GET() {
  try {
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["admin"]);

    const workspaces = getActiveWorkspaceIds(principal);
    if (!workspaces.length) {
      return privateJson({
        stats: { total_consultations: 0, today_consultations: 0, active_consultations: 0, total_revenue: 0, open_safety_alerts: 0 },
        monthly_volume: [],
        top_diagnoses: [],
        doctor_performance: [],
      });
    }

    const today = new Date().toISOString().split("T")[0];
    const sixMonthsAgo = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000).toISOString();

    const { data: consultations, error: cErr } = await admin
      .from("consultations")
      .select("id,doctor_id,status,started_at")
      .in("workspace_id", workspaces)
      .order("started_at", { ascending: false })
      .limit(1000);
    if (cErr) throw cErr;

    const allConsultations = consultations ?? [];
    const consultationIds = allConsultations.map((c) => c.id);

    const totalConsultations = allConsultations.length;
    const todayConsultations = allConsultations.filter((c) => c.started_at >= today).length;
    const activeConsultations = allConsultations.filter((c) => c.status === "active").length;

    const monthlyData: Record<string, number> = {};
    for (const c of allConsultations) {
      if (c.started_at >= sixMonthsAgo) {
        const month = new Date(c.started_at).toLocaleDateString("en-US", { month: "short", year: "2-digit" });
        monthlyData[month] = (monthlyData[month] ?? 0) + 1;
      }
    }

    let totalRevenue = 0;
    let openSafetyAlerts = 0;
    const diagCounts: Record<string, number> = {};

    if (consultationIds.length) {
      const [billingRes, emrVersionsRes, emrEntriesRes, safetyRes] = await Promise.all([
        admin.from("billing_drafts").select("total,total_paise").in("consultation_id", consultationIds),
        admin.from("emr_versions").select("snapshot,icd_codes").in("consultation_id", consultationIds),
        admin.from("emr_entries").select("diagnosis").in("consultation_id", consultationIds),
        admin
          .from("safety_alerts")
          .select("id", { count: "exact", head: true })
          .in("consultation_id", consultationIds)
          .eq("acknowledged", false),
      ]);

      for (const b of billingRes.data ?? []) {
        const paise = typeof b.total_paise === "number" ? b.total_paise / 100 : 0;
        const rupees = typeof b.total === "number" ? b.total : Number(b.total ?? 0);
        totalRevenue += paise || rupees || 0;
      }

      openSafetyAlerts = safetyRes.count ?? 0;

      for (const ev of emrVersionsRes.data ?? []) {
        const snap = ev.snapshot as { diagnosis?: unknown } | null;
        if (Array.isArray(snap?.diagnosis)) {
          for (const d of snap.diagnosis) {
            if (typeof d === "string" && d.trim()) diagCounts[d.trim()] = (diagCounts[d.trim()] ?? 0) + 1;
          }
        }
      }

      for (const entry of emrEntriesRes.data ?? []) {
        if (Array.isArray(entry.diagnosis)) {
          for (const d of entry.diagnosis) {
            if (typeof d === "string" && d.trim()) diagCounts[d.trim()] = (diagCounts[d.trim()] ?? 0) + 1;
          }
        }
      }
    }

    const topDiagnoses = Object.entries(diagCounts)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 8)
      .map(([name, count]) => ({ name, count }));

    const { data: memberships } = await admin
      .from("workspace_memberships")
      .select("user_id")
      .in("workspace_id", workspaces)
      .eq("role", "doctor")
      .eq("status", "active");

    const docIds = [...new Set((memberships ?? []).map((m) => m.user_id))];
    let doctorPerf: Array<{ name: string; department: string | null; consultations: number }> = [];
    if (docIds.length) {
      const { data: doctors } = await admin
        .from("users")
        .select("id,name,department")
        .in("id", docIds)
        .eq("role", "doctor");
      doctorPerf = (doctors ?? []).map((doc) => ({
        name: doc.name,
        department: doc.department ?? null,
        consultations: allConsultations.filter((c) => c.doctor_id === doc.id).length,
      }));
    }

    return privateJson({
      stats: {
        total_consultations: totalConsultations,
        today_consultations: todayConsultations,
        active_consultations: activeConsultations,
        total_revenue: Math.round(totalRevenue * 100) / 100,
        open_safety_alerts: openSafetyAlerts,
      },
      monthly_volume: Object.entries(monthlyData).map(([month, count]) => ({ month, count })),
      top_diagnoses: topDiagnoses,
      doctor_performance: doctorPerf,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
