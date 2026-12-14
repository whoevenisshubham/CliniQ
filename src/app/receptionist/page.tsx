import { redirect } from "next/navigation";
import { requirePrincipal } from "@/lib/server/auth/context";
import { DashboardShell } from "@/components/shared/DashboardShell";
import { ReceptionistDashboardClient } from "@/components/receptionist/ReceptionistDashboardClient";

export const dynamic = "force-dynamic";

export default async function ReceptionistPage() {
  const principal = await requirePrincipal().catch(() => null);
  if (!principal || !["receptionist", "admin"].includes(principal.role)) {
    redirect("/login");
  }

  return (
    <DashboardShell
      user={{
        id: principal.id,
        name: principal.name,
        email: principal.email,
        role: principal.role,
        avatar_url: principal.avatar_url,
      }}
    >
      <ReceptionistDashboardClient
        user={{
          id: principal.id,
          name: principal.name,
          email: principal.email,
          role: principal.role,
          workspaceId: principal.memberships?.[0]?.workspace_id ?? null,
        }}
      />
    </DashboardShell>
  );
}
