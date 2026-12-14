import { redirect } from "next/navigation";
import { requirePrincipal } from "@/lib/server/auth/context";
import { AdminAuditClient } from "@/components/admin/AdminAuditClient";

export const dynamic = "force-dynamic";

export default async function AdminAuditPage() {
  const p = await requirePrincipal().catch(() => null);
  if (!p || p.role !== "admin") redirect("/login");
  return <AdminAuditClient user={{ id: p.id, name: p.name, email: p.email, role: p.role }} />;
}
