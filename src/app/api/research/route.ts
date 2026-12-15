import { buildEpidemiologyContext } from "@/lib/epidemiology";
import { getSupabaseServerClient } from "@/lib/supabase-server";
import { researchView, researchManage, researchCSV } from "@/lib/server/research/service";
import { privateJson, errorResponse, readJson, requireSameOrigin, HttpError } from "@/lib/server/http";
import { getActiveWorkspaceIds, requireAuthContext, requireRole } from "@/lib/server/scope";

export async function GET(request: Request) {
  try {
    const u = new URL(request.url);
    if ([...u.searchParams.keys()].some((k) => !["workspace", "release", "format"].includes(k))) {
      throw new HttpError(400, "FILTER_UNAVAILABLE", "Arbitrary research filters are not supported.");
    }

    const explicitWorkspace = u.searchParams.get("workspace");
    if (explicitWorkspace) {
      const data = await researchView(await getSupabaseServerClient(), explicitWorkspace);
      if (u.searchParams.get("format") === "csv") {
        return new Response(researchCSV(data, u.searchParams.get("release") ?? ""), {
          headers: {
            "content-type": "text/csv; charset=utf-8",
            "content-disposition": 'attachment; filename="approved-care-aggregate.csv"',
            "cache-control": "private, no-store",
            vary: "Cookie",
          },
        });
      }
      return privateJson({ data });
    }

    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["research", "admin"]);

    const workspaces = getActiveWorkspaceIds(principal);
    if (!workspaces.length) {
      return privateJson({
        summary: { totalCases: 0, uniqueIcdCodes: 0, activeClusters: 0 },
        topConditions: [],
        epidemiologyFactors: [],
      });
    }

    const { data: consults, error: cErr } = await admin
      .from("consultations")
      .select("id,started_at,consultation_type,mode,patient_id,patients(dob,gender)")
      .in("workspace_id", workspaces)
      .order("started_at", { ascending: false })
      .limit(1000);
    if (cErr) throw cErr;

    const consultRows = consults ?? [];
    const cIds = consultRows.map((c) => c.id);
    const condCounts = new Map<string, number>();
    const icdSet = new Set<string>();
    const monthlyBuckets = new Map<string, { month: string; encounters: number; acuteInfections: number; chronicCare: number; sortKey: string }>();
    const ageBuckets: Record<string, number> = { "<18": 0, "18-35": 0, "36-55": 0, "56+": 0 };
    const deidentifiedCases: Array<{
      caseRef: string;
      ageBracket: string;
      gender: string;
      visitType: string;
      mode: string;
      icdCodes: string[];
      diagnosis: string[];
      month: string;
    }> = [];

    const versionByConsult = new Map<string, { diagnosis: string[]; icds: string[] }>();
    if (cIds.length > 0) {
      const { data: versions, error: vErr } = await admin
        .from("emr_versions")
        .select("consultation_id,snapshot,icd_codes")
        .in("consultation_id", cIds);
      if (vErr) throw vErr;

      for (const v of versions ?? []) {
        const snap = v.snapshot as { diagnosis?: unknown } | null;
        const diags = Array.isArray(snap?.diagnosis)
          ? snap.diagnosis.filter((d): d is string => typeof d === "string" && d.trim().length > 0)
          : [];
        const icds = Array.isArray(v.icd_codes)
          ? (v.icd_codes as Array<{ code?: string }>).map((ic) => ic?.code).filter((c): c is string => Boolean(c))
          : [];

        for (const d of diags) {
          condCounts.set(d.trim(), (condCounts.get(d.trim()) ?? 0) + 1);
        }
        for (const code of icds) {
          icdSet.add(code);
        }
        versionByConsult.set(v.consultation_id, { diagnosis: diags, icds });
      }
    }

    const nowYear = new Date().getUTCFullYear();
    const seenPatients = new Set<string>();
    for (const c of consultRows) {
      const d = new Date(c.started_at);
      const sortKey = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
      const monthLabel = d.toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });
      if (!monthlyBuckets.has(sortKey)) {
        monthlyBuckets.set(sortKey, { month: monthLabel, encounters: 0, acuteInfections: 0, chronicCare: 0, sortKey });
      }
      const b = monthlyBuckets.get(sortKey)!;
      b.encounters += 1;

      const info = versionByConsult.get(c.id);
      const joinedDiag = (info?.diagnosis ?? []).join(" ").toLowerCase();
      if (/dengue|bronchitis|uti|sinusitis|viral|fever|otitis/.test(joinedDiag)) {
        b.acuteInfections += 1;
      } else {
        b.chronicCare += 1;
      }

      const pt = Array.isArray(c.patients) ? c.patients[0] : (c.patients as { dob?: string | null; gender?: string | null } | null);
      let bracket = "36-55";
      if (pt?.dob) {
        const age = Math.max(0, nowYear - new Date(pt.dob).getUTCFullYear());
        bracket = age < 18 ? "<18" : age <= 35 ? "18-35" : age <= 55 ? "36-55" : "56+";
      }
      if (!seenPatients.has(c.patient_id)) {
        seenPatients.add(c.patient_id);
        ageBuckets[bracket] += 1;
      }

      if (info && info.diagnosis.length > 0 && deidentifiedCases.length < 25) {
        deidentifiedCases.push({
          caseRef: `CASE-${c.id.slice(-4).toUpperCase()}`,
          ageBracket: bracket,
          gender: pt?.gender === "F" ? "Female" : pt?.gender === "M" ? "Male" : "Other",
          visitType: c.consultation_type ?? "general",
          mode: c.mode ?? "in-person",
          icdCodes: info.icds,
          diagnosis: info.diagnosis,
          month: monthLabel,
        });
      }
    }

    if (u.searchParams.get("format") === "csv") {
      const header = "case_ref,age_bracket,gender,visit_type,mode,icd_codes,diagnosis,month";
      const rows = deidentifiedCases.map((r) =>
        [
          r.caseRef,
          r.ageBracket,
          r.gender,
          r.visitType,
          r.mode,
          `"${r.icdCodes.join(";")}"`,
          `"${r.diagnosis.join(";").replace(/"/g, '""')}"`,
          r.month,
        ].join(",")
      );
      return new Response([header, ...rows].join("\n"), {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": 'attachment; filename="cliniq-deidentified-cohort.csv"',
          "cache-control": "private, no-store",
          vary: "Cookie",
        },
      });
    }

    const sorted = [...condCounts.entries()].sort((a, b) => b[1] - a[1]);
    const topMax = sorted[0]?.[1] ?? 1;
    const topConditions = sorted.slice(0, 10).map(([condition, count]) => ({
      condition,
      count,
      pct: Math.round((count / topMax) * 100),
    }));

    const epi = buildEpidemiologyContext("gurugram");
    const epidemiologyFactors = epi.profile.high_prevalence.slice(0, 4).map((condition: string) => ({
      factor: `${condition} (${epi.seasonLabel})`,
      adjustment: "+20% seasonal weight",
    }));

    return privateJson({
      summary: {
        totalCases: cIds.length,
        uniqueIcdCodes: icdSet.size,
        activeClusters: sorted.length,
        consentedPatients: seenPatients.size,
      },
      topConditions,
      epidemiologyFactors,
      monthlyTrend: [...monthlyBuckets.values()].sort((a, b) => a.sortKey.localeCompare(b.sortKey)),
      ageStrata: Object.entries(ageBuckets).map(([group, count]) => ({ group, count })),
      recentDeidentifiedCases: deidentifiedCases,
    });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    return privateJson({
      data: await researchManage(
        await getSupabaseServerClient(),
        request.headers.get("idempotency-key") ?? "",
        await readJson(request, 2048)
      ),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
