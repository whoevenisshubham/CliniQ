import { redirect } from "next/navigation";
import { requirePrincipal } from "@/lib/server/auth/context";
import { PatientPrescriptionsClient } from "@/components/patient/PatientPrescriptionsClient";

export const dynamic = "force-dynamic";

export default async function PatientPrescriptionsPage() {
  const principal = await requirePrincipal().catch(() => null);
  if (!principal || principal.role !== "patient") redirect("/login");

  return (
    <PatientPrescriptionsClient
      user={{
        id: principal.id,
        name: principal.name,
        email: principal.email,
        role: principal.role,
      }}
    />
  );
}
