import { errorResponse, privateJson } from "@/lib/server/http";
import { requireAuthContext } from "@/lib/server/scope";

export interface IcdSearchResult {
  code: string;
  description: string;
  source: "local" | "nih";
}

const COMMON_INDIAN_OPD_ICD: IcdSearchResult[] = [
  { code: "R50.9", description: "Fever, unspecified", source: "local" },
  { code: "J06.9", description: "Acute upper respiratory infection, unspecified", source: "local" },
  { code: "J02.9", description: "Acute pharyngitis, unspecified", source: "local" },
  { code: "J20.9", description: "Acute bronchitis, unspecified", source: "local" },
  { code: "A09", description: "Infectious gastroenteritis and colitis, unspecified", source: "local" },
  { code: "A01.0", description: "Typhoid fever", source: "local" },
  { code: "A90", description: "Dengue fever [classical dengue]", source: "local" },
  { code: "B54", description: "Unspecified malaria", source: "local" },
  { code: "I10", description: "Essential (primary) hypertension", source: "local" },
  { code: "E11.9", description: "Type 2 diabetes mellitus without complications", source: "local" },
  { code: "J45.909", description: "Unspecified asthma, uncomplicated", source: "local" },
  { code: "J44.9", description: "Chronic obstructive pulmonary disease, unspecified", source: "local" },
  { code: "G43.909", description: "Migraine, unspecified, not intractable", source: "local" },
  { code: "K21.9", description: "Gastro-esophageal reflux disease without esophagitis", source: "local" },
  { code: "K30", description: "Functional dyspepsia", source: "local" },
  { code: "N39.0", description: "Urinary tract infection, site not specified", source: "local" },
  { code: "D50.9", description: "Iron deficiency anemia, unspecified", source: "local" },
  { code: "E03.9", description: "Hypothyroidism, unspecified", source: "local" },
  { code: "J30.9", description: "Allergic rhinitis, unspecified", source: "local" },
  { code: "L30.9", description: "Dermatitis, unspecified", source: "local" },
  { code: "H10.9", description: "Unspecified conjunctivitis", source: "local" },
  { code: "M54.50", description: "Low back pain, unspecified", source: "local" },
  { code: "M17.9", description: "Osteoarthritis of knee, unspecified", source: "local" },
  { code: "I25.10", description: "Atherosclerotic heart disease of native coronary artery", source: "local" },
  { code: "E78.5", description: "Hyperlipidemia, unspecified", source: "local" },
  { code: "F41.9", description: "Anxiety disorder, unspecified", source: "local" },
  { code: "F32.9", description: "Major depressive disorder, single episode, unspecified", source: "local" },
  { code: "Z34.90", description: "Encounter for supervision of normal pregnancy, unspecified", source: "local" },
  { code: "B34.9", description: "Viral infection, unspecified", source: "local" },
  { code: "H66.90", description: "Otitis media, unspecified", source: "local" },
  { code: "J18.9", description: "Pneumonia, unspecified organism", source: "local" },
  { code: "E55.9", description: "Vitamin D deficiency, unspecified", source: "local" },
  { code: "E53.8", description: "Deficiency of other specified B group vitamins (B12)", source: "local" },
  { code: "N40.0", description: "Benign prostatic hyperplasia without lower urinary tract symptoms", source: "local" },
  { code: "E28.2", description: "Polycystic ovarian syndrome", source: "local" },
];

async function searchNihIcd10(query: string, limit: number): Promise<IcdSearchResult[]> {
  try {
    const url = `https://clinicaltables.nlm.nih.gov/api/icd10cm/v3/search?sf=code,name&terms=${encodeURIComponent(
      query
    )}&maxList=${Math.min(limit, 25)}`;
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as unknown[];
    const rows = Array.isArray(json?.[3]) ? (json[3] as unknown[]) : [];
    const results: IcdSearchResult[] = [];
    for (const row of rows) {
      if (Array.isArray(row) && typeof row[0] === "string" && typeof row[1] === "string") {
        results.push({ code: row[0], description: row[1], source: "nih" });
      }
    }
    return results;
  } catch {
    return [];
  }
}

export async function GET(request: Request) {
  try {
    await requireAuthContext();
    const { searchParams } = new URL(request.url);
    const q = (searchParams.get("q") ?? "").trim();
    const rawLimit = Number(searchParams.get("limit") ?? 15);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, rawLimit), 25) : 15;

    if (q.length < 2) {
      return privateJson({ data: COMMON_INDIAN_OPD_ICD.slice(0, limit), results: COMMON_INDIAN_OPD_ICD.slice(0, limit) });
    }

    const qLower = q.toLowerCase();
    const localMatches = COMMON_INDIAN_OPD_ICD.filter(
      (item) =>
        item.code.toLowerCase().includes(qLower) ||
        item.description.toLowerCase().includes(qLower)
    );

    const nihMatches = await searchNihIcd10(q, limit);
    const seen = new Set<string>();
    const merged: IcdSearchResult[] = [];
    for (const item of [...localMatches, ...nihMatches]) {
      if (seen.has(item.code)) continue;
      seen.add(item.code);
      merged.push(item);
      if (merged.length >= limit) break;
    }

    return privateJson({ data: merged, results: merged });
  } catch (error) {
    return errorResponse(error);
  }
}
