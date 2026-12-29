import Link from "next/link";
import { requirePermission } from "@/lib/authz/actor";
import { hasPermission, hasTenantScope } from "@/lib/authz/policy";
import { isFeatureEnabled } from "@/lib/features";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { listEngagementTriggers } from "@/lib/services/chat-engagement";
import { ChatTriggersManager } from "@/components/chat-triggers-manager";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import {
  ArrowLeft,
} from "@phosphor-icons/react/ssr";

export const dynamic = "force-dynamic";

export default async function ChatTriggersPage() {
  const actor = await requirePermission("chat.view");
  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, actor.tenantId))
    .limit(1);
  const enabled = isFeatureEnabled("liveChat", tenant?.settings);
  const canManage =
    hasPermission(actor, "chat.manage") && hasTenantScope(actor, "chat.manage");

  if (!enabled) {
    return (
      <div className="space-y-5">
        <h1 className="font-display text-[2rem] font-normal tracking-[-0.015em] text-foreground">Engagement triggers</h1>
        <div className="rounded-xl border border-border bg-muted/40 p-6 text-sm text-muted-foreground">
          Live chat is not enabled for this workspace. Ask an admin to turn on
          the{""}
          <code className="mx-1 rounded bg-muted px-1.5 py-0.5 text-foreground">
            liveChat
          </code>{" "}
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

  const rows = await listEngagementTriggers(actor.tenantId).catch(() => []);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Engagement triggers"
        subtitle="Proactive invitations the chat widget shows when a visitor matches a rule."
        action={
          <Button
            variant="outline"
            size="sm"
            className="h-9 gap-1.5 px-3 text-xs"
            asChild
          >
            <Link href="/dashboard/chat">
              <ArrowLeft className="h-3.5 w-3.5" /> Back to inbox
            </Link>
          </Button>
        }
      />
      <ChatTriggersManager triggers={rows} canManage={canManage} />
    </div>
  );
}
