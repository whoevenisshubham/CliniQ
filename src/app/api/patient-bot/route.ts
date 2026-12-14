import Groq from "groq-sdk";
import { z } from "zod";
import { errorResponse, HttpError, privateJson, readJson, requireSameOrigin } from "@/lib/server/http";
import { parseZod, requireAuthContext, requireRole, resolveAuthorizedPatient, UUID_REGEX } from "@/lib/server/scope";

const BotMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(2000),
});

const PatientBotSchema = z.object({
  messages: z.array(BotMessageSchema).min(1).max(20),
  patientId: z.string().regex(UUID_REGEX).optional(),
  patientContext: z.record(z.string(), z.unknown()).optional(),
});

const DISCLAIMER = "⚕️ This is AI-generated guidance based on your records. Always consult your doctor for medical decisions.";

const SYSTEM_PROMPT = `You are CLINIQ+ Patient Assistant — an empathetic health record guide.
RULES:
1. Answer ONLY from the numbered retrieved record sources [SRC-1]..[SRC-8] and the patient's approved records below.
2. Cite supporting sources inline using [SRC-1], [SRC-2], etc.
3. Use clear, plain language. Never diagnose or prescribe new medications.
4. End every reply with: "${DISCLAIMER}"
5. If the retrieved records do not contain the answer, state that honestly.`;

type RagHit = {
  source_id: string;
  source_type: string;
  title: string;
  page: number;
  excerpt: string;
  created_at: string;
  score: number;
};

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["patient", "doctor"]);

    const input = parseZod(PatientBotSchema, await readJson(request, 32768));
    const targetId = principal.role === "patient" ? principal.id : input.patientId;
    if (!targetId) {
      throw new HttpError(400, "PATIENT_REQUIRED", "patientId is required for clinician queries.");
    }
    const patient = await resolveAuthorizedPatient(admin, principal, targetId);

    const lastUserMessage = [...input.messages].reverse().find((m) => m.role === "user")?.content ?? "";
    if (!lastUserMessage) throw new HttpError(400, "QUESTION_REQUIRED", "A user message is required.");

    let hits: RagHit[] = [];
    const ragRes = await admin.rpc("match_patient_knowledge", {
      p_patient_id: patient.id,
      p_query: lastUserMessage,
      p_embedding: null,
      p_limit: 8,
    });
    if (ragRes.error) {
      console.warn("[patient-bot] match_patient_knowledge RPC failed, falling back to scoped lookup:", ragRes.error.message);
      const [{ data: docs }, { data: visits }] = await Promise.all([
        admin
          .from("documents")
          .select("id,title,current_version_id,document_chunks(page,text)")
          .eq("patient_id", patient.id)
          .is("deleted_at", null)
          .eq("status", "ready")
          .limit(4),
        admin
          .from("consultations")
          .select("id,started_at,emr_versions!emr_versions_consultation_id_fkey(id,snapshot,reviewed_at)")
          .eq("patient_id", patient.id)
          .eq("status", "completed")
          .order("started_at", { ascending: false })
          .limit(4),
      ]);

      for (const doc of docs ?? []) {
        const chunks = Array.isArray(doc.document_chunks) ? doc.document_chunks : [];
        for (const chunk of chunks.slice(0, 2)) {
          hits.push({
            source_id: doc.id,
            source_type: "document",
            title: doc.title,
            page: Number(chunk.page ?? 1),
            excerpt: String(chunk.text ?? "").slice(0, 1000),
            created_at: new Date().toISOString(),
            score: 0.25,
          });
        }
      }
      for (const visit of visits ?? []) {
        const versions = Array.isArray(visit.emr_versions) ? visit.emr_versions : [];
        const latest = versions[0] as { id?: string; snapshot?: Record<string, unknown>; reviewed_at?: string } | undefined;
        if (latest?.id && latest.snapshot) {
          const snap = latest.snapshot;
          hits.push({
            source_id: latest.id,
            source_type: "approved_visit",
            title: String(snap.chief_complaint ?? "Approved Consultation"),
            page: 1,
            excerpt: [
              snap.chief_complaint ? `Complaint: ${snap.chief_complaint}` : "",
              Array.isArray(snap.diagnosis) ? `Diagnosis: ${snap.diagnosis.join(", ")}` : "",
              snap.clinical_summary ? `Summary: ${snap.clinical_summary}` : "",
            ]
              .filter(Boolean)
              .join(" | "),
            created_at: latest.reviewed_at ?? visit.started_at,
            score: 0.2,
          });
        }
      }
      hits = hits.slice(0, 8);
    } else if (Array.isArray(ragRes.data)) {
      hits = ragRes.data as RagHit[];
    }

    const citations = hits.map((h, i) => ({
      ref: `SRC-${i + 1}`,
      sourceId: h.source_id,
      sourceType: h.source_type,
      title: h.title,
      page: h.page,
      excerpt: h.excerpt,
    }));

    const sourceBlock = citations.length
      ? citations.map((c) => `[${c.ref}] (${c.sourceType} · ${c.title} · p.${c.page}): ${c.excerpt}`).join("\n")
      : "No matching documents or approved visit records found.";

    const profileNote = `Patient profile: allergies=${JSON.stringify(patient.allergies ?? [])}, chronic_conditions=${JSON.stringify(
      patient.chronic_conditions ?? []
    )}`;

    if (!process.env.GROQ_API_KEY) {
      const fallback = citations.length
        ? `Based on your saved records:\n${citations
            .slice(0, 3)
            .map((c) => `- [${c.ref}] ${c.title} (p.${c.page}): ${c.excerpt.slice(0, 240)}`)
            .join("\n")}\n\n${DISCLAIMER}`
        : `No matching details were found in your saved records, and live AI generation is unconfigured.\n\n${DISCLAIMER}`;
      return privateJson({ reply: fallback, citations, mode: "lexical_evidence_only" });
    }

    const groq = new Groq({ apiKey: process.env.GROQ_API_KEY, maxRetries: 0, timeout: 25000 });
    const candidates = [...new Set([process.env.AI_TEXT_MODEL, "openai/gpt-oss-20b", "qwen/qwen3.8-27b", "openai/gpt-oss-120b", "llama-3.3-70b-versatile"].filter(Boolean) as string[])];
    let reply: string | null = null;
    for (const model of candidates) {
      try {
        const completion = await groq.chat.completions.create({
          model,
          temperature: 0.2,
          max_completion_tokens: 1024,
          messages: [
            { role: "system", content: `${SYSTEM_PROMPT}\n\n${profileNote}\n\nRETRIEVED SOURCES:\n${sourceBlock}` },
            ...input.messages.slice(-10),
          ],
        });
        const text = completion.choices[0]?.message?.content?.trim();
        if (text) {
          reply = text;
          break;
        }
      } catch (err) {
        console.warn(`[patient-bot] Groq model ${model} failed:`, err instanceof Error ? err.message : err);
      }
    }

    if (!reply) {
      const fallback = citations.length
        ? `Based on your saved records:\n${citations
            .slice(0, 3)
            .map((c) => `- [${c.ref}] ${c.title} (p.${c.page}): ${c.excerpt.slice(0, 240)}`)
            .join("\n")}\n\n${DISCLAIMER}`
        : `I could not generate a summary from your records right now.\n\n${DISCLAIMER}`;
      return privateJson({ reply: fallback, citations, mode: "lexical_fallback" });
    }

    return privateJson({ reply, citations, mode: "hybrid_rag_groq" });
  } catch (error) {
    return errorResponse(error);
  }
}
