import { requireAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { automationRules, teams } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { listAgents } from "@/lib/services/tickets";
import { AutomationsManager } from "@/components/automations-manager";

export const dynamic = "force-dynamic";

export default async function AutomationsPage() {
  const user = await requireAdmin();
  const tenantId = user.tenantId;

  const [ruleRows, agentRows, teamRows] = await Promise.all([
    db.select().from(automationRules).where(eq(automationRules.tenantId, tenantId)).orderBy(automationRules.position, automationRules.createdAt),
    listAgents(tenantId),
    db.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.tenantId, tenantId)),
  ]);

  return (
    <AutomationsManager
      rules={ruleRows.map((r) => ({
        id: r.id, name: r.name, description: r.description, event: r.event,
        conditions: r.conditions ?? [], actions: r.actions ?? [], active: r.active,
        position: r.position, runCount: r.runCount,
      }))}
      agents={agentRows.map((a) => ({ id: a.id, name: a.name }))}
      teams={teamRows}
    />
  );
}
