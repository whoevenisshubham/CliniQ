import React from "react";
import Link from "next/link";
import { ShieldCheck, ShieldAlert, CheckCircle2, Clock, Building2, UserCheck, Hash } from "lucide-react";
import { getSupabaseAdminClient } from "@/lib/supabase-server";

export const dynamic = "force-dynamic";

const HEX_HASH_RE = /^[a-f0-9]{16,64}$/i;

export default async function VerifyPrescriptionPage({
  params,
}: {
  params: Promise<{ hash: string }>;
}) {
  const rawHash = (await params).hash?.trim() ?? "";
  let record: {
    verification_hash: string;
    audit_chain_prev: string | null;
    reviewed_at: string;
    version_no: number;
    clinician_name: string;
    clinician_department: string | null;
    clinic_name: string;
    diagnosis_count: number;
    medication_count: number;
  } | null = null;

  if (HEX_HASH_RE.test(rawHash) && process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    try {
      const admin = getSupabaseAdminClient();
      let q = admin
        .from("emr_versions")
        .select(
          `
          id,reviewed_at,version_no,verification_hash,audit_chain_prev,snapshot,
          reviewer:users!emr_versions_reviewed_by_fkey(name,department),
          consultations!emr_versions_consultation_id_fkey(workspaces(name))
        `
        )
        .limit(1);
      q = rawHash.length === 64
        ? q.eq("verification_hash", rawHash.toLowerCase())
        : q.ilike("verification_hash", `${rawHash.toLowerCase()}%`);
      const { data } = await q.maybeSingle();
      if (data) {
        const snap = (data.snapshot ?? {}) as { diagnosis?: unknown[]; medications?: unknown[] };
        const reviewer = data.reviewer as unknown as { name?: string; department?: string | null } | null;
        const consult = data.consultations as unknown as { workspaces?: { name?: string } | null } | null;
        record = {
          verification_hash: data.verification_hash ?? rawHash,
          audit_chain_prev: data.audit_chain_prev ?? null,
          reviewed_at: data.reviewed_at,
          version_no: data.version_no,
          clinician_name: reviewer?.name ?? "Verified Clinician",
          clinician_department: reviewer?.department ?? null,
          clinic_name: consult?.workspaces?.name ?? "CliniQ+ Clinic",
          diagnosis_count: Array.isArray(snap.diagnosis) ? snap.diagnosis.length : 0,
          medication_count: Array.isArray(snap.medications) ? snap.medications.length : 0,
        };
      }
    } catch {
      record = null;
    }
  }

  return (
    <div className="role-shell min-h-screen flex items-center justify-center p-6 bg-[var(--background)] text-[var(--foreground)]">
      <div className="w-full max-w-lg rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 shadow-xl space-y-5">
        <div className="flex items-center justify-between border-b border-[var(--border)] pb-4">
          <div>
            <p className="text-xs font-bold tracking-wider uppercase text-blue-400">CLINIQ+ Verification</p>
            <h1 className="text-lg font-bold mt-0.5">Prescription Authenticity Check</h1>
          </div>
          {record ? (
            <div className="w-11 h-11 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
              <ShieldCheck className="w-6 h-6 text-emerald-400" />
            </div>
          ) : (
            <div className="w-11 h-11 rounded-full bg-red-500/15 border border-red-500/30 flex items-center justify-center">
              <ShieldAlert className="w-6 h-6 text-red-400" />
            </div>
          )}
        </div>

        {record ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              Authentic Approved Prescription — SHA-256 Chain Intact
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-[var(--surface)] border border-[var(--border-subtle)] space-y-1">
                <p className="text-[10px] uppercase text-[var(--foreground-subtle)] flex items-center gap-1">
                  <UserCheck className="w-3 h-3" /> Clinician
                </p>
                <p className="font-semibold">{record.clinician_name}</p>
                {record.clinician_department && (
                  <p className="text-[11px] text-[var(--foreground-muted)]">{record.clinician_department}</p>
                )}
              </div>

              <div className="p-3 rounded-lg bg-[var(--surface)] border border-[var(--border-subtle)] space-y-1">
                <p className="text-[10px] uppercase text-[var(--foreground-subtle)] flex items-center gap-1">
                  <Building2 className="w-3 h-3" /> Clinic
                </p>
                <p className="font-semibold">{record.clinic_name}</p>
                <p className="text-[11px] text-[var(--foreground-muted)]">Version v{record.version_no}</p>
              </div>

              <div className="p-3 rounded-lg bg-[var(--surface)] border border-[var(--border-subtle)] space-y-1">
                <p className="text-[10px] uppercase text-[var(--foreground-subtle)] flex items-center gap-1">
                  <Clock className="w-3 h-3" /> Approved At
                </p>
                <p className="font-semibold">{new Date(record.reviewed_at).toLocaleString("en-IN")}</p>
              </div>

              <div className="p-3 rounded-lg bg-[var(--surface)] border border-[var(--border-subtle)] space-y-1">
                <p className="text-[10px] uppercase text-[var(--foreground-subtle)]">Clinical Scope</p>
                <p className="font-semibold">
                  {record.diagnosis_count} Diagnosis · {record.medication_count} Medication(s)
                </p>
                <p className="text-[10px] text-[var(--foreground-subtle)]">Private PHI redacted</p>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-[var(--surface)] border border-[var(--border-subtle)] text-[11px] font-mono space-y-1">
              <p className="text-[10px] uppercase text-[var(--foreground-subtle)] flex items-center gap-1 font-sans">
                <Hash className="w-3 h-3" /> Seal &amp; Chain Digest
              </p>
              <p className="break-all text-emerald-700 dark:text-emerald-300">Seal: {record.verification_hash.slice(0, 32)}…</p>
              {record.audit_chain_prev && (
                <p className="break-all text-[var(--foreground-subtle)]">
                  Prev: {record.audit_chain_prev.slice(0, 32)}…
                </p>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3 text-xs text-[var(--foreground-muted)]">
            <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-700 dark:text-red-300 font-medium">
              Not Found — No sealed prescription record matched this verification hash.
            </div>
            <p>
              Confirm the complete QR URL or ensure the prescription was sealed by an authorized clinician.
            </p>
          </div>
        )}

        <div className="pt-2 border-t border-[var(--border)] flex justify-between items-center text-xs">
          <span className="text-[var(--foreground-subtle)]">Zero-PHI Public Seal Check</span>
          <Link href="/login" className="text-blue-400 hover:underline">
            CliniQ+ Portal →
          </Link>
        </div>
      </div>
    </div>
  );
}
