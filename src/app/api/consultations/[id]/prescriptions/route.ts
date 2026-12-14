import { randomUUID } from "node:crypto";
import { z } from "zod";
import { lookupDrug } from "@/lib/jan-aushadhi";
import { errorResponse, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";
import { parseZod, requireAuthContext, resolveAuthorizedConsultation, UUID_REGEX } from "@/lib/server/scope";

const RxItemSchema = z.object({
  id: z.string().regex(UUID_REGEX).optional(),
  name: z.string().trim().min(1).max(200).optional(),
  medication_name: z.string().trim().min(1).max(200).optional(),
  generic_name: z.string().trim().max(200).optional().nullable(),
  dose: z.string().trim().max(200).optional().nullable(),
  dosage: z.string().trim().max(200).optional().nullable(),
  frequency: z.string().trim().max(200).optional().nullable(),
  duration: z.string().trim().max(200).optional().nullable(),
  route: z.string().trim().max(100).optional().nullable(),
  instructions: z.string().trim().max(500).optional().nullable(),
});

const PostPrescriptionsSchema = z.object({
  prescriptions: z.array(RxItemSchema).min(1).max(30),
});

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { admin, principal } = await requireAuthContext();
    await resolveAuthorizedConsultation(admin, principal, id, "read");

    let query = admin
      .from("prescriptions")
      .select("*")
      .eq("consultation_id", id)
      .order("prescribed_at", { ascending: false });

    if (principal.role === "patient") {
      query = query.not("approved_emr_version_id", "is", null);
    }

    const { data, error } = await query;
    if (error) throw error;
    return privateJson({ prescriptions: data ?? [] });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    requireSameOrigin(request);
    const { id } = await params;
    const { admin, principal } = await requireAuthContext();
    const consultation = await resolveAuthorizedConsultation(admin, principal, id, "doctor_write");
    const input = parseZod(PostPrescriptionsSchema, await readJson(request, 32768));

    const now = new Date().toISOString();
    const rows = input.prescriptions
      .map((rx) => {
        const medName = (rx.name ?? rx.medication_name ?? "").trim();
        if (!medName) return null;
        const jan = lookupDrug(medName);
        const entry = jan.found ? jan.entry : undefined;
        const brandPrice = entry?.brand_price_per_unit ?? null;
        const janPrice = entry?.jan_aushadhi_price_per_unit ?? null;
        const monthlySavings =
          jan.monthly_savings_14day ??
          (brandPrice !== null && janPrice !== null ? Math.max(0, Math.round((brandPrice - janPrice) * 14 * 100) / 100) : null);

        return {
          consultation_id: consultation.id,
          patient_id: consultation.patient_id,
          doctor_id: principal.id,
          medication_item_id: rx.id ?? randomUUID(),
          medication_name: medName,
          generic_name: rx.generic_name ?? entry?.molecule ?? null,
          brand_name: jan.brand_matched ?? entry?.brand_examples?.[0] ?? null,
          brand_price: brandPrice,
          generic_price: entry?.generic_price_per_unit ?? null,
          jan_aushadhi_available: Boolean(entry),
          jan_aushadhi_price: janPrice,
          jan_aushadhi_store: jan.nearest_store?.name ?? (entry ? "PM Janaushadhi Kendra" : null),
          monthly_savings: monthlySavings,
          dosage: rx.dose ?? rx.dosage ?? null,
          frequency: rx.frequency ?? null,
          duration: rx.duration ?? null,
          route: rx.route ?? "Oral",
          instructions: rx.instructions ?? null,
          status: "active",
          prescribed_at: now,
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);

    const { data, error } = await admin.from("prescriptions").insert(rows).select("*");
    if (error) throw error;

    return privateJson({ prescriptions: data ?? [] }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
