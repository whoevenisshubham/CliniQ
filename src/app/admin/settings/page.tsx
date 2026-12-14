import { redirect } from "next/navigation";
import { requirePrincipal } from "@/lib/server/auth/context";
import { AdminSettingsClient } from "@/components/admin/AdminSettingsClient";

export const dynamic = "force-dynamic";

export default async function AdminSettingsPage() {
  const p = await requirePrincipal().catch(() => null);
  if (!p || p.role !== "admin") redirect("/login");
  return <AdminSettingsClient user={{ id: p.id, name: p.name, email: p.email, role: p.role }} />;
}
