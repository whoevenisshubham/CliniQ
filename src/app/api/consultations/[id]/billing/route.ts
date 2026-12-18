import { z } from "zod";
import { errorResponse, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";
import { parseZod, requireAuthContext, resolveAuthorizedConsultation } from "@/lib/server/scope";

const BillingBodySchema = z.object({
  line_items: z.array(z.record(z.string(), z.unknown())).max(60).default([]),
  subtotal: z.number().min(0).max(10_000_000).default(0),
  tax: z.number().min(0).max(10_000_000).default(0),
  total: z.number().min(0).max(10_000_000).default(0),
  discount: z.number().min(0).max(10_000_000).default(0),
  insurance_eligible: z.boolean().default(false),
  insurance_name: z.string().trim().max(120).optional().nullable(),
  insurance_covered: z.number().min(0).max(10_000_000).default(0),
  patient_payable: z.number().min(0).max(10_000_000).optional(),
  payment_status: z.enum(["paid", "pending", "partial", "insurance-pending"]).default("pending"),
  payment_method: z.string().trim().max(60).optional().nullable(),
  receipt_no: z.string().trim().max(60).optional().nullable(),
  status: z.enum(["draft", "finalized", "submitted"]).default("draft"),
});

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { admin, principal } = await requireAuthContext();
    const consultation = await resolveAuthorizedConsultation(admin, principal, id, "read");

    const [{ data: billing }, { data: tariffs }] = await Promise.all([
      admin.from("billing_drafts").select("*").eq("consultation_id", consultation.id).maybeSingle(),
      consultation.workspace_id
        ? admin.from("illustrative_tariffs").select("version,effective_on,items").eq("workspace_id", consultation.workspace_id)
        : Promise.resolve({ data: [] }),
    ]);

    return privateJson({ billing: billing ?? null, tariffs: tariffs ?? [] });
  } catch (error) {
    return errorResponse(error);
  }
}

async function upsertBilling(request: Request, consultationId: string) {
  requireSameOrigin(request);
  const { admin, principal } = await requireAuthContext();
  const consultation = await resolveAuthorizedConsultation(admin, principal, consultationId, "doctor_write");
  const input = parseZod(BillingBodySchema, await readJson(request, 32768));

  const { data: existing } = await admin
    .from("billing_drafts")
    .select("*")
    .eq("consultation_id", consultation.id)
    .maybeSingle();

  const subtotalPaise = Math.max(0, Math.round(input.subtotal * 100));
  const taxPaise = Math.max(0, Math.round(input.tax * 100));
  const totalPaise = Math.max(0, Math.round(input.total * 100));
  const patientPayable =
    input.patient_payable !== undefined
      ? input.patient_payable
      : Math.max(0, input.total - input.discount - input.insurance_covered);

  const payload = {
    consultation_id: consultation.id,
    line_items: input.line_items,
    subtotal: input.subtotal,
    tax: input.tax,
    total: input.total,
    subtotal_paise: subtotalPaise,
    tax_paise: taxPaise,
    total_paise: totalPaise,
    discount: input.discount,
    insurance_eligible: input.insurance_eligible,
    insurance_name: input.insurance_name ?? null,
    insurance_covered: input.insurance_covered,
    patient_payable: patientPayable,
    payment_status: input.payment_status,
    payment_method: input.payment_method ?? null,
    receipt_no: input.receipt_no ?? existing?.receipt_no ?? `CLQ-${consultation.id.slice(0, 8).toUpperCase()}`,
    status: input.status,
    revision: (typeof existing?.revision === "number" ? existing.revision : 0) + 1,
    reviewed_by: principal.id,
    reviewed_at: new Date().toISOString(),
  };

  const { data: billing, error } = await admin
    .from("billing_drafts")
    .upsert(payload, { onConflict: "consultation_id" })
    .select("*")
    .single();
  if (error) throw error;

  return privateJson({ billing });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    return await upsertBilling(request, id);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    return await upsertBilling(request, id);
  } catch (error) {
    return errorResponse(error);
  }
}
