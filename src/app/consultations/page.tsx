import { redirect } from "next/navigation";
import { requirePrincipal } from "@/lib/server/auth/context";
import { ConsultationReview, ApprovedRecord } from "@/components/consultation/ConsultationReview";
import { ActiveConsultationClient } from "@/components/doctor/ActiveConsultationClient";
import { WorkspaceFrame } from "@/components/shared/WorkspaceFrame";
import { DashboardShell } from "@/components/shared/DashboardShell";
import { RecordLayout } from "@/components/documents/DocumentSurface";
import { getSupabaseServerClient } from "@/lib/supabase-server";
import { validateClinicalSnapshot } from "@/lib/clinical/schema";
import Link from "next/link";
export const dynamic = "force-dynamic";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    id?: string;
    patient?: string;
    view?: string;
    version?: string;
  }>;
}) {
  const p = await requirePrincipal().catch(() => null);
  if (!p || !["doctor", "patient"].includes(p.role)) redirect("/login");
  const { id, patient, view, version } = await searchParams;
  if (version) {
    const client = await getSupabaseServerClient(),
      r = await client.from("emr_versions").select("*").eq("id", version).maybeSingle();
    let valid = false;
    try {
      if (r.data && (!id || r.data.consultation_id === id)) {
        validateClinicalSnapshot(r.data.snapshot);
        valid = true;
      }
    } catch {
      /* Corrupt or unavailable source is not substituted with another version. */
    }
    const metadata = valid ? await client.rpc("clinical_print_metadata", { vid: version }) : null;
    if (!metadata?.data || metadata.error) valid = false;
    return (
      <WorkspaceFrame principal={p}>
        <RecordLayout provider={p.role === "doctor"} section="consultations">
          <Link className="text-link" href="/consultations">
            All reviewed records
          </Link>
          {valid ? (
            <>
              <h1 className="text-2xl font-semibold">Selected reviewed record</h1>
              <p className="my-3">
                Later amendments are separate records; this selection is not replaced by a newer draft.
              </p>
              <ApprovedRecord
                record={{ ...r.data, metadata: metadata?.error ? undefined : metadata?.data }}
              />
            </>
          ) : (
            <p role="alert">The selected reviewed record is unavailable.</p>
          )}
        </RecordLayout>
      </WorkspaceFrame>
    );
  }

  if (p.role === "doctor" && view !== "history") {
    let resolvedConsultationId = id && id !== "new" ? id : undefined;
    if (!resolvedConsultationId) {
      const client = await getSupabaseServerClient();
      const { data: activeVisit } = await client
        .from("consultations")
        .select("id")
        .eq("doctor_id", p.id)
        .eq("status", "active")
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (activeVisit?.id) resolvedConsultationId = activeVisit.id;
    }
    return (
      <WorkspaceFrame principal={p}>
        <DashboardShell
          user={{
            id: p.id,
            name: p.name,
            email: p.email,
            role: p.role,
            avatar_url: p.avatar_url,
          }}
        >
          <ActiveConsultationClient
            consultationId={resolvedConsultationId}
            patientName={patient}
            doctorName={p.name}
          />
        </DashboardShell>
      </WorkspaceFrame>
    );
  }

  return (
    <WorkspaceFrame principal={p}>
      <ConsultationReview
        key={`${p.id}:${id ?? "list"}:${patient ?? ""}:${view ?? ""}:${version ?? ""}`}
        actorId={p.id}
        provider={p.role === "doctor"}
        initialVersion={version}
        historyOnly={view === "history"}
        initialPatient={patient}
        initialId={id && id !== "new" ? id : null}
      />
    </WorkspaceFrame>
  );
}
