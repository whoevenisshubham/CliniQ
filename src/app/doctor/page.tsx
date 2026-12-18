import { redirect } from "next/navigation";
import { requirePrincipal } from "@/lib/server/auth/context";
import { DoctorDashboardClient } from "@/components/doctor/DoctorDashboardClient";

export const dynamic = "force-dynamic";

export default async function DoctorDashboardPage() {
  const principal = await requirePrincipal().catch(() => null);
  if (!principal || principal.role !== "doctor") redirect("/login");

  return (
    <DoctorDashboardClient
      user={{
        id: principal.id,
        name: principal.name,
        email: principal.email,
        role: principal.role,
        workspaceId: principal.memberships?.[0]?.workspace_id ?? null,
      }}
    />
  );
}
