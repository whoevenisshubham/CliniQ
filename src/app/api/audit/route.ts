import { z } from "zod";
import { GENESIS_HASH, hashAuditEntry, verifyChain } from "@/lib/audit-chain";
import type { AuditEntry, AuditEventType, UserRole } from "@/lib/types";
import { errorResponse, HttpError, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";
import {
  getActiveWorkspaceIds,
  parseZod,
  requireAuthContext,
  requireRole,
  resolveAuthorizedConsultation,
  UUID_REGEX,
} from "@/lib/server/scope";

const AuditPostSchema = z.object({
  consultationId: z.string().regex(UUID_REGEX).optional(),
  eventType: z.string().trim().min(1).max(80).optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
  entry: z
    .object({
      consultation_id: z.string().regex(UUID_REGEX),
      event_type: z.string().trim().min(1).max(80),
      payload: z.record(z.string(), z.unknown()).default({}),
    })
    .optional(),
});

export async function GET(request: Request) {
  try {
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["doctor", "admin", "receptionist"]);

    const { searchParams } = new URL(request.url);
    const consultationId = searchParams.get("consultationId");
    const workspaces = getActiveWorkspaceIds(principal);

    if (!consultationId || consultationId === "all") {
      if (!workspaces.length) return privateJson({ entries: [], chainValid: true });
      let query = admin
        .from("audit_log")
        .select("*")
        .in("workspace_id", workspaces)
        .order("timestamp", { ascending: false })
        .limit(100);

      if (principal.role === "doctor") {
        const { data: docVisits } = await admin
          .from("consultations")
          .select("id")
          .eq("doctor_id", principal.id)
          .in("workspace_id", workspaces)
          .limit(200);
        const ids = (docVisits ?? []).map((v) => v.id);
        if (!ids.length) return privateJson({ entries: [], chainValid: true });
        query = query.in("consultation_id", ids);
      }

      const { data, error } = await query;
      if (error) throw error;
      return privateJson({ entries: data ?? [], chainValid: true });
    }

    await resolveAuthorizedConsultation(admin, principal, consultationId, "read");
    const { data, error } = await admin
      .from("audit_log")
      .select("*")
      .eq("consultation_id", consultationId)
      .order("sequence_no", { ascending: true, nullsFirst: false })
      .order("timestamp", { ascending: true });
    if (error) throw error;

    const entries = (data ?? []) as AuditEntry[];
    const chainValid = entries.length ? await verifyChain(entries) : true;
    return privateJson({ entries, chainValid });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["doctor", "admin", "receptionist"]);

    const parsed = parseZod(AuditPostSchema, await readJson(request));
    const consultationId = parsed.entry?.consultation_id ?? parsed.consultationId;
    const eventType = (parsed.entry?.event_type ?? parsed.eventType) as AuditEventType | undefined;
    const payload = parsed.entry?.payload ?? parsed.payload ?? {};

    if (!consultationId || !eventType) {
      throw new HttpError(400, "INVALID_INPUT", "consultationId and eventType are required.");
    }

    const consultation = await resolveAuthorizedConsultation(admin, principal, consultationId, "read");

    const { data: latest } = await admin
      .from("audit_log")
      .select("sequence_no,hash")
      .eq("consultation_id", consultationId)
      .order("sequence_no", { ascending: false, nullsFirst: false })
      .order("timestamp", { ascending: false })
      .limit(1)
      .maybeSingle();

    const nextSeq = (typeof latest?.sequence_no === "number" ? latest.sequence_no : 0) + 1;
    const previousHash = latest?.hash ?? GENESIS_HASH;
    const timestamp = new Date().toISOString();
    const hash = await hashAuditEntry(previousHash, eventType, payload, timestamp);

    const { data: inserted, error } = await admin
      .from("audit_log")
      .insert({
        consultation_id: consultationId,
        event_type: eventType,
        actor_id: principal.id,
        actor_role: principal.role as UserRole,
        payload,
        timestamp,
        hash,
        previous_hash: previousHash,
        workspace_id: consultation.workspace_id,
        sequence_no: nextSeq,
        event_version: 1,
      })
      .select("*")
      .single();

    if (error) throw error;

    return privateJson({ ok: true, persisted: true, entry: inserted }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
