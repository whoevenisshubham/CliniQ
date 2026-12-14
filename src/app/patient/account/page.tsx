import { redirect } from "next/navigation";
import { requirePrincipal } from "@/lib/server/auth/context";
import { PatientAccountClient } from "@/components/patient/PatientAccountClient";

export const dynamic = "force-dynamic";

export default async function PatientAccountPage() {
  const principal = await requirePrincipal().catch(() => null);
  if (!principal || principal.role !== "patient") redirect("/login");

  return (
    <PatientAccountClient
      user={{
        id: principal.id,
        name: principal.name,
        email: principal.email,
        role: principal.role,
      }}
    />
  );
}
