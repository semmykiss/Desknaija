import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { requireActor, canEnterDashboard } from "@/lib/authz/actor";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { DashboardShell } from "@/components/dashboard-shell";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireActor();
  if (!canEnterDashboard(actor)) redirect("/portal");

  const roleLabel =
    actor.assignments.length > 0
      ? [...new Set(actor.assignments.map((a) => a.roleName))].join(", ")
      : actor.legacyRole;
  const permissions = [...actor.permissions];
  const [tenantRow] = await db
    .select({ name: tenants.name })
    .from(tenants)
    .where(eq(tenants.id, actor.tenantId))
    .limit(1);

  return (
    <DashboardShell
      role={roleLabel}
      name={actor.name}
      email={actor.email}
      permissions={permissions}
      workspaceName={tenantRow?.name ?? "Workspace"}
    >
      {children}
    </DashboardShell>
  );
}
