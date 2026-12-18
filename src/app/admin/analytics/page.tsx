import { redirect } from "next/navigation";
import { requirePrincipal } from "@/lib/server/auth/context";
import { AdminAnalyticsClient } from "@/components/admin/AdminAnalyticsClient";

export const dynamic = "force-dynamic";

export default async function AdminAnalyticsPage() {
  const p = await requirePrincipal().catch(() => null);
  if (!p || p.role !== "admin") redirect("/login");
  return <AdminAnalyticsClient user={{ id: p.id, name: p.name, email: p.email, role: p.role }} />;
}
