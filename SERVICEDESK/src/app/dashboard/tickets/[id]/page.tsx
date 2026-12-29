import { notFound } from "next/navigation";
import Link from "next/link";
import { requirePermission } from "@/lib/authz/actor";
import { getTicket, listAgentOptions } from "@/lib/services/tickets";
import { describeWhatsAppWindowForTicket } from "@/lib/channels/whatsapp-outbound";
import { listResources } from "@/lib/services/resources";
import { listGroups, listDepartments } from "@/lib/services/rbac";
import { listActiveCustomFields } from "@/lib/services/ticket-fields";
import { listTicketAttachments } from "@/lib/services/attachments";
import { listChildTickets } from "@/lib/services/ticket-links";
import { listApprovalRequests } from "@/lib/services/approvals";
import { listTicketTasks } from "@/lib/services/ticket-tasks";
import { listTicketTime } from "@/lib/services/ticket-time";
import { TicketTasks, type TaskItem } from "@/components/ticket-tasks";
import {
  TicketTimeTracker,
  type TicketTimeData,
} from "@/components/ticket-time-tracker";
import { isFeatureEnabled } from "@/lib/features";
import {
  canAccessTicket,
  coveredDepartments,
  hasPermission,
  hasTenantScope,
} from "@/lib/authz/policy";
import type { PermissionCode } from "@/lib/authz/permissions";
import { authorizeTicket } from "@/lib/authz/tickets";
import { TicketDetail } from "@/components/ticket-detail";
import { TicketApprovals } from "@/components/ticket-approvals";
import type { ApprovalRow } from "@/components/approvals-manager";
import {
  ArrowLeft,
  ListChecks,
  Plus,
} from "@phosphor-icons/react/ssr";
import { ticketNumber } from "@/lib/utils";
import { db } from "@/lib/db";
import { tenants, tickets, services } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

export default async function TicketDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await requirePermission("ticket.view");
  const { id } = await params;
  const [
    data,
    tenantRow,
    agentRows,
    allGroups,
    allDepartments,
    macroRows,
    cannedRows,
  ] = await Promise.all([
    getTicket(actor.tenantId, id, actor),
    db
      .select({ settings: tenants.settings })
      .from(tenants)
      .where(eq(tenants.id, actor.tenantId))
      .limit(1)
      .then((rows) => rows[0] ?? null),
    listAgentOptions(actor.tenantId),
    listGroups(actor.tenantId),
    listDepartments(actor.tenantId),
    listResources("macros", actor),
    listResources("canned-replies", actor),
  ]);
  if (!data) notFound();

  const whatsappWindow = await describeWhatsAppWindowForTicket(
    data.ticket,
  ).catch(() => null);

  const fieldsEnabled = isFeatureEnabled("customFields", tenantRow?.settings);
  const attachmentsEnabled = isFeatureEnabled(
    "attachments",
    tenantRow?.settings,
  );
  const linksEnabled = isFeatureEnabled("ticketLinks", tenantRow?.settings);
  const aiEnabled =
    isFeatureEnabled("aiCopilot", tenantRow?.settings) &&
    hasPermission(actor, "ai.use");
  const canUseAiReply =
    aiEnabled &&
    canAccessTicket(
      actor,
      data.ticket,
      data.departmentRestricted === true,
      "ticket.reply",
    );

  const canMerge =
    linksEnabled &&
    canAccessTicket(
      actor,
      data.ticket,
      data.departmentRestricted === true,
      "ticket.merge",
    );
  const canSplit = canAccessTicket(
    actor,
    data.ticket,
    data.departmentRestricted === true,
    "ticket.create",
  );

  // approvals for this ticket (only when the workflowBuilder flag is on).
  const approvalsEnabled = isFeatureEnabled(
    "workflowBuilder",
    tenantRow?.settings,
  );
  const canRequestApproval =
    approvalsEnabled && hasPermission(actor, "approval.request");
  const canDecideApproval =
    approvalsEnabled && hasPermission(actor, "approval.decide");
  const canViewApprovals =
    approvalsEnabled &&
    (hasPermission(actor, "approval.view") || canRequestApproval);

  // Resolve parent / merge-target summaries, but only if the actor can see them.
  async function linkedSummary(ticketId: string | null) {
    if (!ticketId || !linksEnabled) return null;
    try {
      await authorizeTicket(actor, ticketId, "ticket.view");
    } catch {
      return null;
    }
    const [row] = await db
      .select({
        id: tickets.id,
        number: tickets.number,
        subject: tickets.subject,
        status: tickets.status,
      })
      .from(tickets)
      .where(
        and(eq(tickets.id, ticketId), eq(tickets.tenantId, actor.tenantId)),
      )
      .limit(1);
    return row ?? null;
  }

  // Everything below depends only on the ticket already loaded above, so run
  // it as one batch instead of serialising fields -> links -> service -> tasks
  // -> approvals round trips.
  const tasksAndTimePromise = Promise.all([
    listTicketTasks(actor, data.ticket.id),
    listTicketTime(actor, data.ticket.id),
  ]).catch(() => null);
  const [
    fieldDefs,
    attachmentRows,
    childRows,
    parentTicket,
    mergedInto,
    serviceRow,
    tasksAndTime,
    approvalRows,
  ] = await Promise.all([
    fieldsEnabled
      ? listActiveCustomFields(actor.tenantId, data.ticket.departmentId)
      : Promise.resolve([]),
    attachmentsEnabled
      ? listTicketAttachments(actor.tenantId, data.ticket.id)
      : Promise.resolve([]),
    linksEnabled
      ? listChildTickets(actor, actor.tenantId, data.ticket.id)
      : Promise.resolve([]),
    linkedSummary(data.ticket.parentTicketId),
    linkedSummary(data.ticket.mergedIntoId),
    data.ticket.serviceId
      ? db
          .select({ name: services.name })
          .from(services)
          .where(
            and(
              eq(services.id, data.ticket.serviceId),
              eq(services.tenantId, actor.tenantId),
            ),
          )
          .limit(1)
          .then((rows) => rows[0] ?? null)
      : Promise.resolve(null),
    tasksAndTimePromise,
    canViewApprovals
      ? listApprovalRequests(actor, {
          ticketId: data.ticket.id,
          limit: 50,
        }).catch(() => [])
      : Promise.resolve([]),
  ]);
  // the catalogue service this ticket was filed for.
  const serviceName: string | null = serviceRow?.name ?? null;
  const ticketApprovals =
    approvalRows as unknown as ApprovalRow[];

  // Only offer groups/departments that exist and are active; transfer targets are
  // further validated server-side by the transfer endpoint.
  const teamRows = allGroups
    .filter((g) => g.group.isActive)
    .map((g) => ({
      id: g.group.id,
      name: g.group.name,
      departmentId: g.group.departmentId,
    }));

  const transferCovered = hasTenantScope(actor, "ticket.transfer")
    ? null
    : coveredDepartments(actor, "ticket.transfer").ids;
  const departments = allDepartments
    .filter((d) => d.department.isActive)
    .filter(
      (d) =>
        transferCovered === null || transferCovered.includes(d.department.id),
    )
    .map((d) => ({ id: d.department.id, name: d.department.name }));

  const canTransfer =
    canAccessTicket(
      actor,
      data.ticket,
      data.departmentRestricted === true,
      "ticket.transfer",
    ) &&
    (departments.some((d) => d.id !== data.ticket.departmentId) ||
      (canAccessTicket(
        actor,
        data.ticket,
        data.departmentRestricted === true,
        "ticket.assign",
      ) &&
        agentRows.some((a) => a.id !== data.ticket.assigneeId)));

  const canUploadAttachments =
    attachmentsEnabled &&
    (["ticket.reply", "ticket.note", "ticket.update"] as PermissionCode[]).some(
      (p) =>
        canAccessTicket(
          actor,
          data.ticket,
          data.departmentRestricted === true,
          p,
        ),
    );

  const canUpdateTicket = canAccessTicket(
    actor,
    data.ticket,
    data.departmentRestricted === true,
    "ticket.update",
  );
  const canViewTaskModule = hasPermission(actor, "task.view");
  const canCreateTaskModule = hasPermission(actor, "task.create");

  let taskItems: TaskItem[] = [];
  let timeData: TicketTimeData = {
    entries: [],
    summary: {
      totalMinutes: 0,
      billableMinutes: 0,
      running: false,
      entryCount: 0,
    },
  };
  if (tasksAndTime) {
    const [tasks, time] = tasksAndTime;
    taskItems = tasks.map((t) => ({
      id: t.id,
      title: t.title,
      notes: t.notes,
      assigneeId: t.assigneeId,
      assigneeName: t.assigneeName,
      dueAt: t.dueAt ? new Date(t.dueAt).toISOString() : null,
      done: t.done,
      doneAt: t.doneAt ? new Date(t.doneAt).toISOString() : null,
      doneByName: t.doneByName,
      createdByName: t.createdByName,
    }));
    timeData = {
      entries: time.entries.map((e) => ({
        id: e.id,
        userId: e.userId,
        userName: e.userName,
        startedAt: new Date(e.startedAt).toISOString(),
        endedAt: e.endedAt ? new Date(e.endedAt).toISOString() : null,
        minutes: e.minutes,
        billable: e.billable,
        note: e.note,
      })),
      summary: time.summary,
    };
  }

  return (
    <div className="space-y-5">
      <nav className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/dashboard/tickets"
          className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card px-3 py-1.5 text-[12px] font-medium text-muted-foreground transition-colors hover:border-foreground/25 hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Tickets
        </Link>
        <span className="rounded-full border border-border/70 bg-card px-3 py-1 text-xs font-medium tabular-nums text-muted-foreground">
          {ticketNumber(data.ticket.number)}
        </span>
      </nav>
      <TicketDetail
        ticket={data.ticket}
        customer={data.customer}
        messages={data.messages}
        events={data.events}
        followers={data.followers}
        agents={agentRows.map((a) => ({
          id: a.id,
          name: a.name,
          role: a.role,
        }))}
        teams={teamRows}
        departments={departments}
        departmentName={data.departmentName}
        macros={macroRows as any}
        cannedReplies={cannedRows as any}
        liveSla={data.liveSla}
        whatsappWindow={
          whatsappWindow
            ? {
                open: whatsappWindow.open,
                remainingMs: whatsappWindow.remainingMs,
                lastInboundAt: whatsappWindow.lastInboundAt
                  ? whatsappWindow.lastInboundAt.toISOString()
                  : null,
                expiresAt: whatsappWindow.expiresAt
                  ? whatsappWindow.expiresAt.toISOString()
                  : null,
                serverNow: whatsappWindow.serverNow.toISOString(),
              }
            : null
        }
        currentUser={{ id: actor.userId, name: actor.name }}
        canTransfer={canTransfer}
        customFieldDefs={fieldDefs.map((f) => ({
          slug: f.slug,
          name: f.name,
          fieldType: f.fieldType,
          options: f.options,
        }))}
        attachments={attachmentRows.map((a) => ({
          id: a.id,
          fileName: a.fileName,
          mimeType: a.mimeType,
          sizeBytes: a.sizeBytes,
          scanStatus: a.scanStatus,
          uploaderId: a.uploaderId,
          messageId: a.messageId ?? null,
          createdAt: new Date(a.createdAt).toISOString(),
        }))}
        canUploadAttachments={canUploadAttachments}
        linksEnabled={linksEnabled}
        canMerge={canMerge}
        parentTicket={parentTicket}
        mergedInto={mergedInto}
        childTickets={childRows}
        serviceName={serviceName}
        aiEnabled={canUseAiReply}
        canSplit={canSplit}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="eyebrow">Support workflow</span>
          <span className="h-3.5 w-px bg-border" aria-hidden />
          <p className="text-xs text-muted-foreground">
            Tasks and effort on this ticket
          </p>
        </div>
        {canViewTaskModule && (
          <div className="flex flex-wrap items-center gap-2">
            {canCreateTaskModule && (
              <Link
                href={`/dashboard/tasks?ticket=${data.ticket.id}&new=1`}
                className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/5 px-3 py-1.5 text-[12px] font-medium text-primary transition-colors hover:bg-primary/10"
              >
                <Plus className="h-3.5 w-3.5" /> New tracked task
              </Link>
            )}
            <Link
              href={`/dashboard/tasks?ticket=${data.ticket.id}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card px-3 py-1.5 text-[12px] font-medium text-muted-foreground transition-colors hover:border-foreground/25 hover:text-foreground"
            >
              <ListChecks className="h-3.5 w-3.5" /> View in Tasks
            </Link>
          </div>
        )}
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <TicketTasks
          ticketId={data.ticket.id}
          initialTasks={taskItems}
          agents={agentRows.map((a) => ({ id: a.id, name: a.name }))}
          canManage={canUpdateTicket}
          currentUserId={actor.userId}
        />
        <TicketTimeTracker
          ticketId={data.ticket.id}
          initial={timeData}
          canManage={canUpdateTicket}
          currentUserId={actor.userId}
        />
      </div>
      {canViewApprovals && (
        <TicketApprovals
          ticketId={data.ticket.id}
          ticketNumber={data.ticket.number}
          approvals={ticketApprovals}
          canRequest={canRequestApproval}
          canDecide={canDecideApproval}
          currentUserId={actor.userId}
        />
      )}
    </div>
  );
}
