import { redirect } from "next/navigation";
import { requireActor, canEnterDashboard } from "@/lib/authz/actor";
import { AppSidebar } from "@/components/app-sidebar";
import { Topbar } from "@/components/topbar";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireActor();
  if (!canEnterDashboard(actor)) redirect("/portal");

  const roleLabel =
    actor.assignments.length > 0
      ? [...new Set(actor.assignments.map((a) => a.roleName))].join(", ")
      : actor.legacyRole;
  const permissions = [...actor.permissions];

  return (
    <div className="flex min-h-screen bg-[hsl(var(--bg))]">
      <AppSidebar role={roleLabel} name={actor.name} email={actor.email} permissions={permissions} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar name={actor.name} role={roleLabel} email={actor.email} permissions={permissions} />
        <main className="flex-1 p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
