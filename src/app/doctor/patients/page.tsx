import { redirect } from "next/navigation";
import { requirePrincipal } from "@/lib/server/auth/context";
import { PatientsClient } from "@/components/doctor/PatientsClient";

export const dynamic = "force-dynamic";

export default async function DoctorPatientsPage() {
  const principal = await requirePrincipal().catch(() => null);
  if (!principal || principal.role !== "doctor") redirect("/login");

  return (
    <PatientsClient
      user={{
        id: principal.id,
        name: principal.name,
        email: principal.email,
        role: principal.role,
      }}
    />
  );
}
