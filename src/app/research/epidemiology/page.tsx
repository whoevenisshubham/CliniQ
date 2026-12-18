import { redirect } from "next/navigation";
import { requirePrincipal } from "@/lib/server/auth/context";
import { ResearchDashboardClient } from "@/components/research/ResearchDashboardClient";

export const dynamic = "force-dynamic";

export default async function ResearchEpidemiologyPage() {
  const p = await requirePrincipal().catch(() => null);
  if (!p || !["research", "admin"].includes(p.role)) redirect("/login");
  return <ResearchDashboardClient user={{ id: p.id, name: p.name, email: p.email, role: p.role }} view="epidemiology" />;
}
