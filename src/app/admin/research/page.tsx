import { redirect } from "next/navigation";
import { requirePrincipal } from "@/lib/server/auth/context";
import { ResearchDashboardClient } from "@/components/research/ResearchDashboardClient";

export const dynamic = "force-dynamic";

export default async function AdminResearchPage() {
  const p = await requirePrincipal().catch(() => null);
  if (!p || p.role !== "admin") redirect("/login");
  return <ResearchDashboardClient user={{ id: p.id, name: p.name, email: p.email, role: p.role }} view="overview" />;
}
