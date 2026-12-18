import { redirect } from "next/navigation";
import { requirePrincipal } from "@/lib/server/auth/context";
import { AdminConsultationsClient } from "@/components/admin/AdminConsultationsClient";

export const dynamic = "force-dynamic";

export default async function AdminConsultationsPage() {
  const p = await requirePrincipal().catch(() => null);
  if (!p || p.role !== "admin") redirect("/login");
  return <AdminConsultationsClient user={{ id: p.id, name: p.name, email: p.email, role: p.role }} />;
}
