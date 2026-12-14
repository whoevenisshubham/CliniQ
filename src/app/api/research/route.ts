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
      .select("id")
      .in("workspace_id", workspaces)
      .limit(1000);
    if (cErr) throw cErr;

    const cIds = (consults ?? []).map((c) => c.id);
    const condCounts = new Map<string, number>();
    const icdSet = new Set<string>();

    if (cIds.length > 0) {
      const { data: versions, error: vErr } = await admin
        .from("emr_versions")
        .select("snapshot,icd_codes")
        .in("consultation_id", cIds);
      if (vErr) throw vErr;

      for (const v of versions ?? []) {
        const snap = v.snapshot as { diagnosis?: unknown } | null;
        if (Array.isArray(snap?.diagnosis)) {
          for (const d of snap.diagnosis) {
            if (typeof d === "string" && d.trim()) {
              condCounts.set(d.trim(), (condCounts.get(d.trim()) ?? 0) + 1);
            }
          }
        }
        if (Array.isArray(v.icd_codes)) {
          for (const ic of v.icd_codes as Array<{ code?: string }>) {
            if (ic?.code) icdSet.add(ic.code);
          }
        }
      }
    }

    const sorted = [...condCounts.entries()].sort((a, b) => b[1] - a[1]);
    const topMax = sorted[0]?.[1] ?? 1;
    const topConditions = sorted.slice(0, 8).map(([condition, count]) => ({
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
      },
      topConditions,
      epidemiologyFactors,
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
