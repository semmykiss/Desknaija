import { requirePermission } from "@/lib/authz/actor";
import { hasPermission, hasTenantScope } from "@/lib/authz/policy";
import { isFeatureEnabled } from "@/lib/features";
import { db } from "@/lib/db";
import { tenants, users } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import {
  listPhoneNumbers,
  listIvrMenus,
  listCalls,
  listSipTrunks,
  getCallCenterStats,
} from "@/lib/services/call-center";
import { listDepartments } from "@/lib/services/rbac";
import { encryptionConfigured } from "@/lib/crypto/secrets";
import { CallsManager } from "@/components/calls-manager";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function CallsPage() {
  const actor = await requirePermission("call.view");
  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, actor.tenantId))
    .limit(1);
  const enabled = isFeatureEnabled("callCenter", tenant?.settings);
  const canManage =
    hasPermission(actor, "call.manage") && hasTenantScope(actor, "call.manage");

  if (!enabled) {
    return (
      <div className="space-y-5">
        <h1 className="font-display text-[2rem] font-normal tracking-[-0.015em] text-foreground">Call center</h1>
        <div className="rounded-xl border border-border bg-muted/40 p-6 text-sm text-muted-foreground">
          The call center is not enabled for this workspace. Ask an admin to
          turn on the
          <code className="mx-1 rounded bg-muted px-1.5 py-0.5 text-foreground">
            callCenter
          </code>
          feature flag in{""}
          <Link
            href="/dashboard/settings"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            Settings → Modules
          </Link>
          .
        </div>
      </div>
    );
  }

  const [numbers, menus, calls, trunks, stats, departmentRows, memberRows] =
    await Promise.all([
      listPhoneNumbers(actor.tenantId).catch(() => []),
      listIvrMenus(actor.tenantId).catch(() => []),
      listCalls({ tenantId: actor.tenantId, limit: 150 }).catch(() => []),
      listSipTrunks(actor.tenantId, { includeSecrets: canManage }).catch(
        () => [],
      ),
      getCallCenterStats(actor.tenantId).catch(() => ({
        numbers: 0,
        menus: 0,
        calls: 0,
        trunks: 0,
        activeCalls: 0,
        inbound: 0,
        outbound: 0,
        today: 0,
        voicemails: 0,
        newVoicemails: 0,
      })),
      listDepartments(actor.tenantId).catch(() => []),
      db
        .select({ id: users.id, name: users.name, email: users.email })
        .from(users)
        .where(
          and(eq(users.tenantId, actor.tenantId), eq(users.isActive, true)),
        )
        .catch(() => []),
    ]);

  const departments = departmentRows
    .filter((row: any) => row.department?.isActive)
    .map((row: any) => ({
      id: row.department.id as string,
      name: row.department.name as string,
      slug: row.department.slug as string,
    }));

  return (
    <CallsManager
      numbers={numbers}
      menus={menus}
      calls={calls}
      trunks={trunks}
      stats={stats}
      departments={departments}
      teamMembers={memberRows}
      canManage={canManage}
      encryptionReady={encryptionConfigured()}
      tenantSlug={tenant?.slug ?? "desknaija-demo"}
      twilioConfigured={Boolean(
        process.env.TWILIO_ACCOUNT_SID &&
        process.env.TWILIO_AUTH_TOKEN &&
        !process.env.TWILIO_ACCOUNT_SID?.startsWith("AC_placeholder"),
      )}
    />
  );
}
