import { redirect } from "next/navigation";
import { requirePrincipal } from "@/lib/server/auth/context";
import { PatientDashboardClient } from "@/components/patient/PatientDashboardClient";

export const dynamic = "force-dynamic";

export default async function PatientDashboardPage() {
  const principal = await requirePrincipal().catch(() => null);
  if (!principal || principal.role !== "patient") redirect("/login");

  return (
    <PatientDashboardClient
      user={{
        id: principal.id,
        name: principal.name,
        email: principal.email,
        role: principal.role,
      }}
    />
  );
}
