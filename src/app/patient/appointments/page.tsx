import { redirect } from "next/navigation";
import { requirePrincipal } from "@/lib/server/auth/context";
import { PatientAppointmentsClient } from "@/components/patient/PatientAppointmentsClient";

export const dynamic = "force-dynamic";

export default async function PatientAppointmentsPage() {
  const principal = await requirePrincipal().catch(() => null);
  if (!principal || principal.role !== "patient") redirect("/login");

  return (
    <PatientAppointmentsClient
      user={{
        id: principal.id,
        name: principal.name,
        email: principal.email,
        role: principal.role,
      }}
    />
  );
}
