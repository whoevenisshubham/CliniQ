import { redirect } from "next/navigation";
import { requirePrincipal } from "@/lib/server/auth/context";
import { BillingClient } from "@/components/doctor/BillingClient";

export const dynamic = "force-dynamic";

export default async function DoctorBillingPage() {
  const principal = await requirePrincipal().catch(() => null);
  if (!principal || principal.role !== "doctor") redirect("/login");

  return (
    <BillingClient
      user={{
        id: principal.id,
        name: principal.name,
        email: principal.email,
        role: principal.role,
      }}
    />
  );
}
