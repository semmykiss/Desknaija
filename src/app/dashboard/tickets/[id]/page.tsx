import { notFound } from "next/navigation";
import Link from "next/link";
import { requireAgent } from "@/lib/auth/session";
import { getTicket, listAgents } from "@/lib/services/tickets";
import { db } from "@/lib/db";
import { teams, macros, cannedReplies } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { TicketDetail } from "@/components/ticket-detail";
import { ArrowLeft } from "lucide-react";
import { ticketNumber } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function TicketDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireAgent();
  const { id } = await params;
  const data = await getTicket(user.tenantId, id);
  if (!data) notFound();

  const [agentRows, teamRows, macroRows, cannedRows] = await Promise.all([
    listAgents(user.tenantId),
    db.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.tenantId, user.tenantId)),
    db.select().from(macros).where(eq(macros.tenantId, user.tenantId)).orderBy(macros.name),
    db.select().from(cannedReplies).where(eq(cannedReplies.tenantId, user.tenantId)).orderBy(cannedReplies.title),
  ]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <Link href="/dashboard/tickets" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Back to tickets
        </Link>
        <span className="text-sm font-medium text-muted-foreground">{ticketNumber(data.ticket.number)}</span>
      </div>
      <TicketDetail
        ticket={data.ticket}
        customer={data.customer}
        messages={data.messages}
        events={data.events}
        followers={data.followers}
        agents={agentRows.map((a) => ({ id: a.id, name: a.name, role: a.role }))}
        teams={teamRows}
        macros={macroRows}
        cannedReplies={cannedRows}
        liveSla={data.liveSla}
        currentUser={{ id: user.id, name: user.name }}
      />
    </div>
  );
}
