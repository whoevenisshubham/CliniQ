import { redirect } from "next/navigation";
import { requirePrincipal } from "@/lib/server/auth/context";
import { PatientReportsClient } from "@/components/patient/PatientReportsClient";

export const dynamic = "force-dynamic";

export default async function PatientReportsPage() {
  const principal = await requirePrincipal().catch(() => null);
  if (!principal || principal.role !== "patient") redirect("/login");

  return (
    <PatientReportsClient
      user={{
        id: principal.id,
        name: principal.name,
        email: principal.email,
        role: principal.role,
      }}
    />
  );
}
