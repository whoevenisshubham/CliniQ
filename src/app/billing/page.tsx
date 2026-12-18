import { redirect } from "next/navigation";
import { requirePrincipal } from "@/lib/server/auth/context";
import { DashboardShell } from "@/components/shared/DashboardShell";
import { BillingClient } from "@/components/doctor/BillingClient";

export const dynamic = "force-dynamic";

export default async function BillingPage() {
  const principal = await requirePrincipal().catch(() => null);
  if (!principal || !["doctor", "admin", "receptionist"].includes(principal.role)) {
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
      <BillingClient
        user={{
          id: principal.id,
          name: principal.name,
          email: principal.email,
          role: principal.role,
        }}
      />
    </DashboardShell>
  );
}
