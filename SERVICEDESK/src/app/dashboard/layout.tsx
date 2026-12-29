import { redirect } from "next/navigation";
import { requireActor, canEnterDashboard } from "@/lib/authz/actor";
import { canUseSupervisorMonitor } from "@/lib/authz/policy";
import { headers } from "next/headers";
import { requestHostFromHeaders, resolveTenantByHost } from "@/lib/tenant-host";
import { DashboardShell } from "@/components/dashboard-shell";
import { db } from "@/lib/db";
import { tenants, users } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { getTerminology } from "@/lib/terminology";
import { getSettings } from "@/lib/settings";
import { isSafeBrandLogo } from "@/lib/portal-shared";
import { isSafeAvatarUrl } from "@/lib/profile";
import { listTicketStatuses } from "@/lib/services/ticket-statuses";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const actor = await requireActor();
  if (!canEnterDashboard(actor)) redirect("/portal");

  // A workspace subdomain only serves its own workspace. Localhost / bare hosts
  // resolve to null, so shared-host local development is unchanged.
  const hostTenant = await resolveTenantByHost(
    requestHostFromHeaders(await headers()),
  );
  if (hostTenant && hostTenant.id !== actor.tenantId)
    redirect("/login?error=TenantMismatch");

  const roleLabel =
    actor.assignments.length > 0
      ? [...new Set(actor.assignments.map((a) => a.roleName))].join(",")
      : actor.legacyRole;
  const permissions = [...actor.permissions];
  const canMonitor = canUseSupervisorMonitor(actor);
  const tenantSettingsPromise = db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, actor.tenantId))
    .limit(1)
    .then((rows) => rows[0]?.settings);
  // Statuses are read for the sidebar; don't let a status-catalogue hiccup
  // block the whole dashboard shell.
  const statusesPromise = listTicketStatuses(actor.tenantId).catch(() => []);
  const mePromise = db
    .select({
      displayName: users.displayName,
      avatarUrl: users.avatarUrl,
      profileColor: users.profileColor,
    })
    .from(users)
    .where(eq(users.id, actor.userId))
    .limit(1)
    .then((rows) => rows[0])
    .catch(() => undefined);
  const [tenantSettings, statuses, me] = await Promise.all([
    tenantSettingsPromise,
    statusesPromise,
    mePromise,
  ]);
  const terminology = getTerminology(tenantSettings);
  const portalBranding = getSettings(tenantSettings).portal;
  const brandLogoUrl =
    portalBranding?.logoUrl && isSafeBrandLogo(portalBranding.logoUrl)
      ? portalBranding.logoUrl.trim()
      : null;
  const avatarUrl =
    me?.avatarUrl && isSafeAvatarUrl(me.avatarUrl) ? me.avatarUrl : null;

  return (
    <DashboardShell
      userId={actor.userId}
      role={roleLabel}
      name={actor.name}
      displayName={me?.displayName ?? null}
      avatarUrl={avatarUrl}
      profileColor={me?.profileColor ?? null}
      email={actor.email}
      permissions={permissions}
      canMonitor={canMonitor}
      terminology={terminology}
      statuses={statuses}
      brandLogoUrl={brandLogoUrl}
    >
      {children}
    </DashboardShell>
  );
}
