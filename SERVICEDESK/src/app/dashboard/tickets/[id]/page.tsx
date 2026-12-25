import { notFound } from "next/navigation";
import Link from "next/link";
import { requirePermission } from "@/lib/authz/actor";
import { getTicket, listAgents } from "@/lib/services/tickets";
import { listResources } from "@/lib/services/resources";
import { listGroups, listDepartments } from "@/lib/services/rbac";
import { listActiveCustomFields } from "@/lib/services/ticket-fields";
import { listTicketAttachments } from "@/lib/services/attachments";
import { listChildTickets } from "@/lib/services/ticket-links";
import { isFeatureEnabled } from "@/lib/features";
import { canAccessTicket, coveredDepartments, hasTenantScope } from "@/lib/authz/policy";
import type { PermissionCode } from "@/lib/authz/permissions";
import { authorizeTicket } from "@/lib/authz/tickets";
import { TicketDetail } from "@/components/ticket-detail";
import { ArrowLeft } from "lucide-react";
import { ticketNumber } from "@/lib/utils";
import { db } from "@/lib/db";
import { tenants, tickets, services } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

export default async function TicketDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePermission("ticket.view");
  const { id } = await params;
  const data = await getTicket(actor.tenantId, id, actor);
  if (!data) notFound();

  const [tenantRow] = await db.select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, actor.tenantId)).limit(1);
  const fieldsEnabled = isFeatureEnabled("customFields", tenantRow?.settings);
  const attachmentsEnabled = isFeatureEnabled("attachments", tenantRow?.settings);
  const linksEnabled = isFeatureEnabled("ticketLinks", tenantRow?.settings);

  const [agentRows, allGroups, allDepartments, macroRows, cannedRows, fieldDefs, attachmentRows, childRows] = await Promise.all([
    listAgents(actor.tenantId),
    listGroups(actor.tenantId),
    listDepartments(actor.tenantId),
    listResources("macros", actor),
    listResources("canned-replies", actor),
    fieldsEnabled ? listActiveCustomFields(actor.tenantId, data.ticket.departmentId) : Promise.resolve([]),
    attachmentsEnabled ? listTicketAttachments(actor.tenantId, data.ticket.id) : Promise.resolve([]),
    linksEnabled ? listChildTickets(actor, actor.tenantId, data.ticket.id) : Promise.resolve([]),
  ]);

  // Resolve parent / merge-target summaries, but only if the actor can see them.
  async function linkedSummary(ticketId: string | null) {
    if (!ticketId || !linksEnabled) return null;
    try {
      await authorizeTicket(actor, ticketId, "ticket.view");
    } catch {
      return null;
    }
    const [row] = await db
      .select({ id: tickets.id, number: tickets.number, subject: tickets.subject, status: tickets.status })
      .from(tickets)
      .where(and(eq(tickets.id, ticketId), eq(tickets.tenantId, actor.tenantId)))
      .limit(1);
    return row ?? null;
  }
  const [parentTicket, mergedInto] = await Promise.all([
    linkedSummary(data.ticket.parentTicketId),
    linkedSummary(data.ticket.mergedIntoId),
  ]);

  // Phase 1g: the catalogue service this ticket was filed for.
  let serviceName: string | null = null;
  if (data.ticket.serviceId) {
    const [svc] = await db
      .select({ name: services.name })
      .from(services)
      .where(and(eq(services.id, data.ticket.serviceId), eq(services.tenantId, actor.tenantId)))
      .limit(1);
    serviceName = svc?.name ?? null;
  }

  // Only offer groups/departments that exist and are active; transfer targets are
  // further validated server-side by the transfer endpoint.
  const teamRows = allGroups
    .filter((g) => g.group.isActive)
    .map((g) => ({ id: g.group.id, name: g.group.name, departmentId: g.group.departmentId }));

  const transferCovered = hasTenantScope(actor, "ticket.transfer")
    ? null
    : coveredDepartments(actor, "ticket.transfer").ids;
  const departments = allDepartments
    .filter((d) => d.department.isActive)
    .filter((d) => transferCovered === null || transferCovered.includes(d.department.id))
    .map((d) => ({ id: d.department.id, name: d.department.name }));

  const canTransfer =
    canAccessTicket(actor, data.ticket, data.departmentRestricted === true, "ticket.transfer") &&
    departments.some((d) => d.id !== data.ticket.departmentId);

  const canUploadAttachments = attachmentsEnabled &&
    (["ticket.reply", "ticket.note", "ticket.update"] as PermissionCode[]).some((p) =>
      canAccessTicket(actor, data.ticket, data.departmentRestricted === true, p)
    );

  const canMerge = linksEnabled &&
    canAccessTicket(actor, data.ticket, data.departmentRestricted === true, "ticket.merge");

  return (
    <div className="space-y-4">
      <nav className="flex items-center justify-between">
        <Link
          href="/dashboard/tickets"
          className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Tickets
        </Link>
        <span className="rounded-full border border-border/70 bg-card px-3 py-1 text-xs font-medium tabular-nums text-muted-foreground shadow-xs">
          {ticketNumber(data.ticket.number)}
        </span>
      </nav>
      <TicketDetail
        ticket={data.ticket}
        customer={data.customer}
        messages={data.messages}
        events={data.events}
        followers={data.followers}
        agents={agentRows.map((a) => ({ id: a.id, name: a.name, role: a.role }))}
        teams={teamRows}
        departments={departments}
        departmentName={data.departmentName}
        macros={macroRows as any}
        cannedReplies={cannedRows as any}
        liveSla={data.liveSla}
        currentUser={{ id: actor.userId, name: actor.name }}
        canTransfer={canTransfer}
        customFieldDefs={fieldDefs.map((f) => ({ slug: f.slug, name: f.name, fieldType: f.fieldType, options: f.options }))}
        attachments={attachmentRows.map((a) => ({
          id: a.id, fileName: a.fileName, mimeType: a.mimeType, sizeBytes: a.sizeBytes,
          scanStatus: a.scanStatus, uploaderId: a.uploaderId, createdAt: new Date(a.createdAt).toISOString(),
        }))}
        canUploadAttachments={canUploadAttachments}
        linksEnabled={linksEnabled}
        canMerge={canMerge}
        parentTicket={parentTicket}
        mergedInto={mergedInto}
        childTickets={childRows}
        serviceName={serviceName}
      />
    </div>
  );
}
