import { redirect } from "next/navigation";
import { requirePrincipal } from "@/lib/server/auth/context";
import { SafetyAlertsClient } from "@/components/doctor/SafetyAlertsClient";

export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ encounter?: string; version?: string }>;
}) {
  const p = await requirePrincipal().catch(() => null);
  if (!p || p.role !== "doctor") redirect("/login");
  const q = await searchParams;
  return (
    <SafetyAlertsClient
      key={`${p.id}:${q.encounter ?? "select"}:${q.version ?? "draft"}`}
      user={{ id: p.id, name: p.name, email: p.email, role: p.role }}
      initialId={q.encounter ?? null}
      initialVersion={q.version ?? null}
    />
  );
}
