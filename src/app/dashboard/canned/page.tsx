import { requireAgent } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { cannedReplies, macros, teams } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { listAgents } from "@/lib/services/tickets";
import { CannedManager } from "@/components/canned-manager";

export const dynamic = "force-dynamic";

export default async function CannedPage() {
  const user = await requireAgent();
  const tenantId = user.tenantId;
  const [canned, macroRows, agentRows, teamRows] = await Promise.all([
    db.select().from(cannedReplies).where(eq(cannedReplies.tenantId, tenantId)).orderBy(cannedReplies.title),
    db.select().from(macros).where(eq(macros.tenantId, tenantId)).orderBy(macros.name),
    listAgents(tenantId),
    db.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.tenantId, tenantId)),
  ]);

  return (
    <CannedManager
      canned={canned.map((c) => ({ id: c.id, title: c.title, shortcut: c.shortcut, category: c.category, body: c.body }))}
      macros={macroRows.map((m) => ({ id: m.id, name: m.name, description: m.description, body: m.body, actions: m.actions ?? [], useCount: m.useCount }))}
      agents={agentRows.map((a) => ({ id: a.id, name: a.name }))}
      teams={teamRows}
    />
  );
}
