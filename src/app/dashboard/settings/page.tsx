import { requireUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { tenants, tags, emailLog, users } from "@/lib/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { getSettings } from "@/lib/settings";
import { SettingsManager } from "@/components/settings-manager";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const sessionUser = await requireUser();
  const isStaff = ["owner", "admin", "agent"].includes(sessionUser.role);
  const isAdmin = ["owner", "admin"].includes(sessionUser.role);
  if (!isStaff) {
    // Customers are routed to the portal.
    const { redirect } = await import("next/navigation");
    redirect("/portal");
  }

  const tenantId = sessionUser.tenantId;
  const [tenantRows, meRows, tagRows, logRows] = await Promise.all([
    db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1),
    db.select().from(users).where(eq(users.id, sessionUser.id)).limit(1),
    db.select().from(tags).where(eq(tags.tenantId, tenantId)).orderBy(tags.name),
    isAdmin
      ? db.select().from(emailLog).where(eq(emailLog.tenantId, tenantId)).orderBy(desc(emailLog.createdAt)).limit(60)
      : Promise.resolve([]),
  ]);
  const tenant = tenantRows[0];
  const me = meRows[0];
  const settings = getSettings(tenant?.settings);

  return (
    <SettingsManager
      isAdmin={isAdmin}
      tenant={{ name: tenant?.name ?? "", slug: tenant?.slug ?? "", plan: tenant?.plan ?? "free", portal: settings.portal ?? {} }}
      profile={{ name: me?.name ?? "", email: me?.email ?? "", title: me?.title ?? "", role: me?.role ?? sessionUser.role }}
      tags={tagRows.map((t) => ({ id: t.id, name: t.name, color: t.color }))}
      emailLog={logRows.map((l) => ({
        id: l.id, to: l.to, subject: l.subject, body: l.body, kind: l.kind, status: l.status,
        error: l.error, createdAt: new Date(l.createdAt).toISOString(),
      }))}
    />
  );
}
