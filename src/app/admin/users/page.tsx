import { redirect } from "next/navigation";
import { requirePrincipal } from "@/lib/server/auth/context";
import { AdminUsersClient } from "@/components/admin/AdminUsersClient";

export const dynamic = "force-dynamic";

export default async function AdminUsersPage() {
  const p = await requirePrincipal().catch(() => null);
  if (!p || p.role !== "admin") redirect("/login");
  return <AdminUsersClient user={{ id: p.id, name: p.name, email: p.email, role: p.role }} />;
}
