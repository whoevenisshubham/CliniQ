import { errorResponse, privateJson } from "@/lib/server/http";
import { getActiveWorkspaceIds, requireAuthContext, requireRole } from "@/lib/server/scope";

function todayIstDate(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

function computeAge(dob: string | null): number | null {
  if (!dob) return null;
  const birth = new Date(dob);
  if (Number.isNaN(birth.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - birth.getFullYear();
  const m = now.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < birth.getDate())) age -= 1;
  return Math.max(age, 0);
}

export async function GET() {
  try {
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["doctor"]);

    const workspaces = getActiveWorkspaceIds(principal);
    if (!workspaces.length) {
      return privateJson({
        kpis: { todayPatients: 0, consultationsDone: 0, activeConsultations: 0, openSafetyAlerts: 0, revenueToday: 0 },
        queue: [],
        appointments: [],
        safetyAlerts: [],
        recentConsultations: [],
        flashback: null,
      });
    }

    const today = todayIstDate();

    const [{ data: consultations }, { data: queue }, { data: appointments }] = await Promise.all([
      admin
        .from("consultations")
        .select(
          `
          id,patient_id,doctor_id,workspace_id,started_at,ended_at,status,consultation_type,chief_complaint,
          patients(id,name,dob,gender,allergies,chronic_conditions),
          emr_versions!emr_versions_consultation_id_fkey(id,version_no,snapshot,icd_codes,reviewed_at)
        `
        )
        .eq("doctor_id", principal.id)
        .in("workspace_id", workspaces)
        .order("started_at", { ascending: false })
        .limit(50),
      admin
        .from("patient_queue")
        .select("*")
        .in("workspace_id", workspaces)
        .or(`doctor_ref.eq.${principal.id},doctor_id.eq.${principal.id}`)
        .or(`service_date.eq.${today},created_at.gte.${today}T00:00:00Z`)
        .order("queue_number", { ascending: true }),
      admin
        .from("appointments")
        .select("*, patients(id,name,dob,gender)")
        .eq("doctor_id", principal.id)
        .in("workspace_id", workspaces)
        .gte("date", today)
        .eq("status", "confirmed")
        .order("date", { ascending: true })
        .limit(20),
    ]);

    const allVisits = consultations ?? [];
    const visitIds = allVisits.map((v) => v.id);

    const [{ data: alerts }, { data: billing }] = visitIds.length
      ? await Promise.all([
          admin
            .from("safety_alerts")
            .select("*")
            .in("consultation_id", visitIds)
            .eq("acknowledged", false)
            .order("created_at", { ascending: false })
            .limit(20),
          admin
            .from("billing_drafts")
            .select("consultation_id,total,total_paise,created_at")
            .in("consultation_id", visitIds),
        ])
      : [{ data: [] }, { data: [] }];

    const todayVisits = allVisits.filter((v) => v.started_at >= today);
    const todayVisitIds = new Set(todayVisits.map((v) => v.id));

    const revenueToday = (billing ?? [])
      .filter((b) => todayVisitIds.has(b.consultation_id) || (b.created_at && b.created_at >= today))
      .reduce((sum, b) => {
        const paise = typeof b.total_paise === "number" ? b.total_paise / 100 : 0;
        const rupees = typeof b.total === "number" ? b.total : Number(b.total ?? 0);
        return sum + (paise || rupees || 0);
      }, 0);

    const queueRows = queue ?? [];
    const primaryQueue = queueRows.find((q) => q.status === "waiting" || q.status === "in-consultation") ?? queueRows[0];
    const focusPatientId = primaryQueue?.patient_ref ?? allVisits[0]?.patient_id ?? null;

    let flashback: Record<string, unknown> | null = null;
    let morningBrief: {
      patientId: string;
      patientName: string;
      patientAge: number | null;
      priority: string;
      queueReason: string | null;
      allergies: string[];
      chronicConditions: string[];
      adherencePct: number | null;
      documentCount: number;
      bpDelta: string | null;
      hba1cDelta: string | null;
      priorVisitCount: number;
    } | null = null;

    if (focusPatientId) {
      const priorApproved = allVisits
        .filter((v) => v.patient_id === focusPatientId && Array.isArray(v.emr_versions) && v.emr_versions.length > 0)
        .slice(0, 4);

      const [{ data: focusPt }, { data: focusAdherence }, { count: docCount }] = await Promise.all([
        admin.from("patients").select("id,name,dob,allergies,chronic_conditions").eq("id", focusPatientId).maybeSingle(),
        admin.from("adherence_events").select("status").eq("patient_id", focusPatientId).limit(200),
        admin.from("documents").select("id", { count: "exact", head: true }).eq("patient_id", focusPatientId).eq("status", "ready"),
      ]);

      const loggedAdh = (focusAdherence ?? []).filter((e) => e.status === "taken" || e.status === "missed");
      const adherencePct = loggedAdh.length > 0 ? Math.round((loggedAdh.filter((e) => e.status === "taken").length / loggedAdh.length) * 100) : null;

      let bpDelta: string | null = null;
      let hba1cDelta: string | null = null;
      if (priorApproved.length >= 2) {
        const readVital = (visitRow: (typeof priorApproved)[number], key: string) => {
          const vObj = (visitRow.emr_versions[0] as { snapshot?: { vitals?: Array<{ name: string; value: number | null }> } })?.snapshot?.vitals;
          return Array.isArray(vObj) ? vObj.find((x) => x.name === key)?.value ?? null : null;
        };
        const latestBp = readVital(priorApproved[0], "bp_systolic");
        const prevBp = readVital(priorApproved[1], "bp_systolic");
        if (typeof latestBp === "number" && typeof prevBp === "number") {
          const diff = latestBp - prevBp;
          bpDelta = `${diff > 0 ? "+" : ""}${diff} mmHg (now ${latestBp})`;
        }
        const latestA1c = readVital(priorApproved[0], "hba1c");
        const prevA1c = readVital(priorApproved[1], "hba1c");
        if (typeof latestA1c === "number" && typeof prevA1c === "number") {
          const diff = Math.round((latestA1c - prevA1c) * 10) / 10;
          hba1cDelta = `${diff > 0 ? "+" : ""}${diff}% (now ${latestA1c}%)`;
        }
      }

      morningBrief = {
        patientId: focusPatientId,
        patientName: focusPt?.name ?? primaryQueue?.patient_name ?? "Patient",
        patientAge: computeAge(focusPt?.dob ?? null),
        priority: primaryQueue?.priority ?? "normal",
        queueReason: primaryQueue?.reason ?? null,
        allergies: Array.isArray(focusPt?.allergies) ? focusPt.allergies : [],
        chronicConditions: Array.isArray(focusPt?.chronic_conditions) ? focusPt.chronic_conditions : [],
        adherencePct,
        documentCount: docCount ?? 0,
        bpDelta,
        hba1cDelta,
        priorVisitCount: priorApproved.length,
      };

      if (priorApproved.length) {
        const latest = priorApproved[0];
        const latestVer = latest.emr_versions[0] as { snapshot?: Record<string, unknown>; reviewed_at?: string };
        flashback = {
          patientId: focusPatientId,
          patientName: (latest.patients as unknown as { name?: string } | null)?.name ?? primaryQueue?.patient_name ?? "Patient",
          patientAge: computeAge((latest.patients as unknown as { dob?: string | null } | null)?.dob ?? null),
          lastVisitAt: latestVer?.reviewed_at ?? latest.started_at,
          chiefComplaint: latestVer?.snapshot?.chief_complaint ?? latest.chief_complaint ?? null,
          diagnoses: latestVer?.snapshot?.diagnosis ?? [],
          medications: latestVer?.snapshot?.medications ?? [],
          vitals: latestVer?.snapshot?.vitals ?? [],
          clinicalSummary: latestVer?.snapshot?.clinical_summary ?? null,
          visitCount: priorApproved.length,
        };
      }
    }

    return privateJson({
      kpis: {
        todayPatients: Math.max(queueRows.length, todayVisits.length),
        consultationsDone: todayVisits.filter((v) => v.status === "completed").length,
        activeConsultations: allVisits.filter((v) => v.status === "active").length,
        openSafetyAlerts: (alerts ?? []).length,
        revenueToday: Math.round(revenueToday * 100) / 100,
      },
      queue: queueRows,
      appointments: appointments ?? [],
      safetyAlerts: alerts ?? [],
      recentConsultations: allVisits.slice(0, 15),
      flashback,
      morningBrief,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
