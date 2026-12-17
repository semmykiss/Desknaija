import { requireAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { teams, teamMembers } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { listAgents } from "@/lib/services/tickets";
import { AgentsManager } from "@/components/agents-manager";

export const dynamic = "force-dynamic";

export default async function AgentsPage() {
  const user = await requireAdmin();
  const tenantId = user.tenantId;

  const [agentRows, teamRows, memberRows] = await Promise.all([
    listAgents(tenantId),
    db.select().from(teams).where(eq(teams.tenantId, tenantId)).orderBy(teams.createdAt),
    db.select({ teamId: teamMembers.teamId, userId: teamMembers.userId }).from(teamMembers),
  ]);

  const agents = agentRows.map((a) => ({
    id: a.id,
    name: a.name,
    email: a.email,
    role: a.role,
    title: a.title,
    availability: a.availability,
    openCount: a.openCount,
    resolvedCount: a.resolvedCount,
  }));

  const memberSet = new Set(memberRows.map((m) => m.teamId));
  const teamsData = teamRows
    .filter((t) => memberSet.has(t.id) || t.tenantId === tenantId)
    .map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      memberIds: memberRows.filter((m) => m.teamId === t.id).map((m) => m.userId),
    }));

  return <AgentsManager agents={agents} teams={teamsData} currentUserId={user.id} currentRole={user.role} />;
}
