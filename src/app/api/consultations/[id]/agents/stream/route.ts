import Groq from "groq-sdk";
import { z } from "zod";
import { buildDeltaExtractionPrompt } from "@/lib/clinical/delta-prompt";
import { inferFollowUpFromTranscript } from "@/lib/clinical/follow-up";
import {
  applyEmrDeltaOps,
  type EmrDeltaOp,
  type FieldProvenanceEntry,
  type RevisionDiffEntry,
} from "@/lib/clinical/merge";
import { evaluateConsultationSafety } from "@/lib/clinical/safety-rules";
import { validateClinicalSnapshot } from "@/lib/clinical/schema";
import { emptySnapshot, type ClinicalSnapshot } from "@/lib/contracts/clinical";
import { errorResponse, HttpError, readJson, requireSameOrigin } from "@/lib/server/http";
import {
  parseZod,
  requireAuthContext,
  requireRole,
  resolveAuthorizedConsultation,
  UUID_REGEX,
} from "@/lib/server/scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const AgentsStreamSchema = z.object({
  transcriptWindow: z.string().min(1).max(20000),
  latestSegmentIds: z.array(z.string().regex(UUID_REGEX)).max(30).optional(),
  targetLanguage: z.enum(["en", "hi", "Hinglish"]).default("hi"),
  trigger: z.enum(["auto", "manual"]).default("auto"),
});

function formatSseEvent(event: string, data: unknown): Uint8Array {
  return new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function deterministicOfflineOps(transcript: string): {
  ops: EmrDeltaOp[];
  gapPrompts: string[];
  reasoningSummary: string;
} {
  const ops: EmrDeltaOp[] = [];
  const gapPrompts: string[] = [];

  const bpMatch = transcript.match(/\b(\d{2,3})\s*\/\s*(\d{2,3})\s*(?:mmhg)?\b/i);
  if (bpMatch) {
    ops.push({ op: "set", path: "vitals.bp_systolic", value: Number(bpMatch[1]) });
    ops.push({ op: "set", path: "vitals.bp_diastolic", value: Number(bpMatch[2]) });
  }

  const tempMatch = transcript.match(/(?:temp(?:erature)?|fever|bukhar)\s*(?:of|is|:)?\s*(\d{2,3}(?:\.\d)?)\s*(?:°?\s*[cf])?/i);
  if (tempMatch) {
    ops.push({ op: "set", path: "vitals.temperature", value: Number(tempMatch[1]) });
  }

  const spo2Match = transcript.match(/(?:spo2|oxygen|sat(?:uration)?)\s*(?:is|of|:)?\s*(\d{2,3})\s*%?/i);
  if (spo2Match) {
    ops.push({ op: "set", path: "vitals.spo2", value: Number(spo2Match[1]) });
  }

  const hrMatch = transcript.match(/(?:pulse|heart\s*rate|hr)\s*(?:is|of|:)?\s*(\d{2,3})\s*(?:bpm)?/i);
  if (hrMatch) {
    ops.push({ op: "set", path: "vitals.heart_rate", value: Number(hrMatch[1]) });
  }

  if (ops.length === 0) {
    gapPrompts.push("Confirm chief complaint, vital signs, and medication dose/duration before sealing.");
  }

  return {
    ops,
    gapPrompts,
    reasoningSummary:
      ops.length > 0
        ? `Offline deterministic extraction captured ${ops.length} vital reading(s).`
        : "GROQ_API_KEY absent; awaiting clinician entry or Groq configuration for semantic NLP extraction.",
  };
}

function buildFallbackVernacularSummary(
  snapshot: ClinicalSnapshot,
  lang: "en" | "hi" | "Hinglish",
  followUpDate: string | null
) {
  const diag = snapshot.diagnosis.length > 0 ? snapshot.diagnosis.join(", ") : snapshot.chief_complaint || "OPD review";
  const medLines = snapshot.medications.map(
    (m) => `${m.name}${m.dose ? ` (${m.dose})` : ""}${m.frequency ? ` — ${m.frequency}` : ""}${m.duration ? ` × ${m.duration}` : ""}`
  );
  if (lang === "hi") {
    return {
      language: "hi",
      headline: `जाँच सारांश: ${diag}`,
      bullets: [
        snapshot.chief_complaint ? `मुख्य समस्या: ${snapshot.chief_complaint}` : "चिकित्सीय परामर्श पूरा हुआ।",
        ...(snapshot.lab_tests_ordered.length > 0
          ? [`सुझाई गई जाँच: ${snapshot.lab_tests_ordered.join(", ")}`]
          : []),
      ],
      medication_instructions: medLines,
      follow_up: followUpDate ? `अगली जाँच: ${followUpDate}` : "लक्षण बढ़ने पर डॉक्टर से मिलें।",
      red_flags: ["तेज़ बुखार, सांस लेने में कठिनाई या चक्कर आने पर तुरंत अस्पताल जाएँ।"],
    };
  }
  if (lang === "Hinglish") {
    return {
      language: "Hinglish",
      headline: `Aaj ki visit ka summary: ${diag}`,
      bullets: [
        snapshot.chief_complaint ? `Mukhya takleef: ${snapshot.chief_complaint}` : "Doctor ke saath check-up complete hua.",
        ...(snapshot.lab_tests_ordered.length > 0
          ? [`Ye tests karwane hain: ${snapshot.lab_tests_ordered.join(", ")}`]
          : []),
      ],
      medication_instructions: medLines,
      follow_up: followUpDate ? `Agla follow-up: ${followUpDate}` : "Agar tabiyat bigde toh turant clinic aayein.",
      red_flags: ["High fever, saans phoolna, ya chest pain hone par turant emergency dikhayein."],
    };
  }
  return {
    language: "en",
    headline: `Visit Summary: ${diag}`,
    bullets: [
      snapshot.chief_complaint ? `Chief complaint: ${snapshot.chief_complaint}` : "Consultation reviewed.",
      ...(snapshot.lab_tests_ordered.length > 0
        ? [`Investigations ordered: ${snapshot.lab_tests_ordered.join(", ")}`]
        : []),
    ],
    medication_instructions: medLines,
    follow_up: followUpDate ? `Follow-up scheduled for ${followUpDate}` : "Return as advised if symptoms persist.",
    red_flags: ["Seek urgent care for persistent high fever, breathlessness, or worsening symptoms."],
  };
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    requireSameOrigin(request);
    const { id } = await context.params;
    const { admin, principal } = await requireAuthContext();
    requireRole(principal, ["doctor"]);

    const consultation = await resolveAuthorizedConsultation(admin, principal, id, "doctor_write");
    if (consultation.status === "completed") {
      throw new HttpError(409, "ENCOUNTER_CLOSED", "Cannot run live agents on an approved consultation.");
    }

    const body = await readJson(request, 65536);
    const input = parseZod(AgentsStreamSchema, body);

    const [{ data: existingDraft }, { data: patient }] = await Promise.all([
      admin.from("clinical_drafts").select("*").eq("consultation_id", id).maybeSingle(),
      admin.from("patients").select("id,name,allergies").eq("id", consultation.patient_id).maybeSingle(),
    ]);

    const currentSnapshot: ClinicalSnapshot =
      (existingDraft?.snapshot as ClinicalSnapshot | undefined) ?? emptySnapshot();
    const currentProvenance: Record<string, FieldProvenanceEntry> =
      (existingDraft?.field_provenance as Record<string, FieldProvenanceEntry> | undefined) ?? {};
    const existingDiffLog: RevisionDiffEntry[] = Array.isArray(existingDraft?.revision_diff_log)
      ? (existingDraft.revision_diff_log as RevisionDiffEntry[])
      : [];
    const allergies: string[] = Array.isArray(patient?.allergies) ? patient.allergies : [];

    const lockedFields = Object.entries(currentProvenance)
      .filter(([, meta]) => meta?.lockedByClinician)
      .map(([field]) => field);

    const stream = new ReadableStream({
      async start(controller) {
        const send = (event: string, data: unknown) => {
          controller.enqueue(formatSseEvent(event, data));
        };

        try {
          // ── Agent 1: Clinical Scribe ──────────────────────────────────────
          send("agent_status", { agent: "scribe", status: "running", detail: "Extracting EMR delta..." });

          const groqKey = process.env.GROQ_API_KEY?.trim();
          const useLiveAi = Boolean(groqKey) && process.env.AI_FORCE_DISABLED !== "true";
          let ops: EmrDeltaOp[] = [];
          let gapPrompts: string[] = [];
          let reasoningSummary = "";
          let aiMode: "live_groq" | "offline_heuristic" = "offline_heuristic";

          if (useLiveAi) {
            try {
              const prompt = buildDeltaExtractionPrompt({
                transcriptWindow: input.transcriptWindow,
                currentSnapshot,
                lockedFields,
                allergies,
                latestSegmentIds: input.latestSegmentIds,
              });
              const client = new Groq({ apiKey: groqKey, maxRetries: 0, timeout: 25000 });
              const candidateModels = [...new Set([process.env.AI_TEXT_MODEL, "openai/gpt-oss-20b", "qwen/qwen3.8-27b", "openai/gpt-oss-120b", "llama-3.3-70b-versatile"].filter(Boolean) as string[])];
              let completion = null;
              for (const activeModel of candidateModels) {
                try {
                  completion = await client.chat.completions.create({
                    model: activeModel,
                    messages: [
                      { role: "system", content: prompt.system },
                      { role: "user", content: prompt.user },
                    ],
                    response_format: { type: "json_object" },
                    ...(activeModel === "openai/gpt-oss-20b" ? { reasoning_effort: "low" as const, include_reasoning: false } : {}),
                    temperature: 0.1,
                    max_completion_tokens: 2048,
                  });
                  if (completion.choices[0]?.message?.content) break;
                } catch {
                  // Try next available Groq model
                }
              }
              if (!completion) throw new Error("No Groq model succeeded");
              const rawText = completion.choices[0]?.message?.content ?? "{}";
              const parsed = JSON.parse(rawText) as {
                ops?: EmrDeltaOp[];
                gap_prompts?: string[];
                reasoning_summary?: string;
              };
              ops = Array.isArray(parsed.ops) ? parsed.ops : [];
              gapPrompts = Array.isArray(parsed.gap_prompts)
                ? parsed.gap_prompts.filter((g) => typeof g === "string" && g.trim()).slice(0, 4)
                : [];
              reasoningSummary =
                typeof parsed.reasoning_summary === "string"
                  ? parsed.reasoning_summary
                  : "Live Scribe extracted delta.";
              aiMode = "live_groq";
            } catch {
              const fallback = deterministicOfflineOps(input.transcriptWindow);
              ops = fallback.ops;
              gapPrompts = fallback.gapPrompts;
              reasoningSummary = `${fallback.reasoningSummary} (Groq fallback)`;
            }
          } else {
            const fallback = deterministicOfflineOps(input.transcriptWindow);
            ops = fallback.ops;
            gapPrompts = fallback.gapPrompts;
            reasoningSummary = fallback.reasoningSummary;
          }

          const merged = applyEmrDeltaOps({
            currentSnapshot,
            currentProvenance,
            ops,
            defaultSegmentIds: input.latestSegmentIds,
          });

          // Ensure strict 8-key snapshot invariant before DB write
          validateClinicalSnapshot(merged.snapshot);

          // Infer follow-up date if not locked
          const inferredFollowUp = inferFollowUpFromTranscript(input.transcriptWindow);
          const nextFollowUp =
            currentProvenance["follow_up_due_at"]?.lockedByClinician
              ? existingDraft?.follow_up_due_at ?? null
              : inferredFollowUp?.dueAtIso ?? existingDraft?.follow_up_due_at ?? null;

          const combinedDiffs = [...existingDiffLog, ...merged.diffs].slice(-50);
          const nextRevision = (existingDraft?.revision ?? 0) + 1;

          await admin.from("clinical_drafts").upsert(
            {
              consultation_id: id,
              snapshot: merged.snapshot,
              field_provenance: merged.provenance,
              gap_prompts: gapPrompts,
              revision_diff_log: combinedDiffs,
              follow_up_due_at: nextFollowUp,
              revision: nextRevision,
              updated_by: principal.id,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "consultation_id" }
          );

          await admin
            .from("consultations")
            .update({ revision: (consultation.revision ?? 0) + 1 })
            .eq("id", id);

          send("scribe_delta", {
            snapshot: merged.snapshot,
            provenance: merged.provenance,
            diffs: merged.diffs,
            revisionDiffLog: combinedDiffs,
            lockedConflicts: merged.lockedConflicts,
            changedFields: merged.changedFields,
            gapPrompts,
            followUpDueAt: nextFollowUp,
            followUpEvidence: inferredFollowUp?.evidence ?? null,
            reasoningSummary,
            revision: nextRevision,
            mode: aiMode,
          });
          send("agent_status", { agent: "scribe", status: "done", detail: reasoningSummary });

          // ── Agent 2: Clinical Safety Guard ────────────────────────────────
          send("agent_status", { agent: "safety", status: "running", detail: "Checking allergies & DDIs..." });
          const alerts = evaluateConsultationSafety({
            snapshot: merged.snapshot,
            patientAllergies: allergies,
            consultationId: id,
          });
          send("safety_result", {
            alerts,
            criticalCount: alerts.filter((a) => a.severity === "critical").length,
          });
          send("agent_status", {
            agent: "safety",
            status: "done",
            detail: alerts.length > 0 ? `${alerts.length} safety alert(s) flagged` : "No conflicts detected",
          });

          // ── Agent 3: Vernacular Patient Translator ────────────────────────
          send("agent_status", {
            agent: "translator",
            status: "running",
            detail: `Preparing ${input.targetLanguage} patient summary...`,
          });

          let vernacularSummary = buildFallbackVernacularSummary(
            merged.snapshot,
            input.targetLanguage,
            inferredFollowUp?.dateInput ?? (nextFollowUp ? nextFollowUp.slice(0, 10) : null)
          );
          let translatorMode: "live_groq" | "deterministic_template" = "deterministic_template";

          if (
            useLiveAi &&
            (merged.snapshot.diagnosis.length > 0 ||
              merged.snapshot.medications.length > 0 ||
              Boolean(merged.snapshot.chief_complaint))
          ) {
            try {
              const client = new Groq({ apiKey: groqKey, maxRetries: 0, timeout: 15000 });
              const transModels = [...new Set([process.env.AI_TEXT_MODEL, "openai/gpt-oss-20b", "qwen/qwen3.8-27b", "openai/gpt-oss-120b", "llama-3.3-70b-versatile"].filter(Boolean) as string[])];
              let transRes = null;
              for (const tm of transModels) {
                try {
                  transRes = await client.chat.completions.create({
                    model: tm,
                    messages: [
                      {
                        role: "system",
                        content: `Translate this OPD consultation into warm, clear patient-friendly language (${input.targetLanguage}). Return JSON ONLY: {"headline":string,"bullets":string[],"medication_instructions":string[],"follow_up":string,"red_flags":string[]}. Never invent medicines or doses.`,
                      },
                      {
                        role: "user",
                        content: JSON.stringify({
                          patientName: patient?.name ?? "Patient",
                          snapshot: merged.snapshot,
                          followUpDate: nextFollowUp,
                        }),
                      },
                    ],
                    response_format: { type: "json_object" },
                    ...(tm === "openai/gpt-oss-20b" ? { reasoning_effort: "low" as const, include_reasoning: false } : {}),
                    temperature: 0.2,
                    max_completion_tokens: 1024,
                  });
                  if (transRes.choices[0]?.message?.content) break;
                } catch {
                  // Try next available Groq model
                }
              }
              if (!transRes) throw new Error("No Groq translator model succeeded");
              const parsedSummary = JSON.parse(transRes.choices[0]?.message?.content ?? "{}") as Record<
                string,
                unknown
              >;
              if (typeof parsedSummary.headline === "string" && parsedSummary.headline.trim()) {
                vernacularSummary = {
                  language: input.targetLanguage,
                  headline: parsedSummary.headline,
                  bullets: Array.isArray(parsedSummary.bullets)
                    ? parsedSummary.bullets.map(String)
                    : vernacularSummary.bullets,
                  medication_instructions: Array.isArray(parsedSummary.medication_instructions)
                    ? parsedSummary.medication_instructions.map(String)
                    : vernacularSummary.medication_instructions,
                  follow_up:
                    typeof parsedSummary.follow_up === "string"
                      ? parsedSummary.follow_up
                      : vernacularSummary.follow_up,
                  red_flags: Array.isArray(parsedSummary.red_flags)
                    ? parsedSummary.red_flags.map(String)
                    : vernacularSummary.red_flags,
                };
                translatorMode = "live_groq";
              }
            } catch {
              // Keep deterministic multilingual template
            }
          }

          if (!currentProvenance["vernacular_summary"]?.lockedByClinician) {
            await admin
              .from("clinical_drafts")
              .update({ vernacular_summary: vernacularSummary })
              .eq("consultation_id", id);
          }

          send("translator_result", {
            vernacularSummary,
            targetLanguage: input.targetLanguage,
            mode: translatorMode,
          });
          send("agent_status", {
            agent: "translator",
            status: "done",
            detail: `Ready (${input.targetLanguage})`,
          });

          send("done", { ok: true, revision: nextRevision });
        } catch (err) {
          send("agent_status", {
            agent: "scribe",
            status: "error",
            detail: err instanceof Error ? err.message : "Agent stream failed",
          });
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
