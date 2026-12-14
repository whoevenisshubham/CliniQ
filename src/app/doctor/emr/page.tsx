import { redirect } from "next/navigation";
import { requirePrincipal } from "@/lib/server/auth/context";
import { EMRRecordsClient } from "@/components/doctor/EMRRecordsClient";

export const dynamic = "force-dynamic";

export default async function DoctorEMRPage() {
  const principal = await requirePrincipal().catch(() => null);
  if (!principal || principal.role !== "doctor") redirect("/login");

  return (
    <EMRRecordsClient
      user={{
        id: principal.id,
        name: principal.name,
        email: principal.email,
        role: principal.role,
      }}
    />
  );
}
