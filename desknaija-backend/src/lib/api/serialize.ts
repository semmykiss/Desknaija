/**
 * Stable JSON shapes for the public REST API.
 *
 * Deliberately excludes internal fields such as portal/CSAT tokens, CSAT
 * answers, metadata blobs and follower lists from ticket summaries. Customers,
 * messages and events use explicit projections as well.
 */
import type { Customer, Message, Ticket, TicketEvent } from "@/lib/db/schema";

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

export type ApiTicketExtras = {
  liveSla?: string | null;
  customerName?: string | null;
  customerEmail?: string | null;
  assigneeName?: string | null;
  groupName?: string | null;
  departmentName?: string | null;
};

export function serializeApiTicket(
  ticket: Ticket,
  extras: ApiTicketExtras = {},
) {
  return {
    id: ticket.id,
    number: ticket.number,
    subject: ticket.subject,
    status: ticket.status,
    priority: ticket.priority,
    channel: ticket.channel,
    type: ticket.type,
    category: ticket.category ?? null,
    tags: ticket.tags ?? [],
    customFields: ticket.customFields ?? {},
    customerId: ticket.customerId ?? null,
    departmentId: ticket.departmentId ?? null,
    groupId: ticket.groupId ?? null,
    assigneeId: ticket.assigneeId ?? null,
    serviceId: ticket.serviceId ?? null,
    parentTicketId: ticket.parentTicketId ?? null,
    mergedIntoId: ticket.mergedIntoId ?? null,
    requesterEmail: ticket.requesterEmail ?? null,
    ccs: Array.isArray(ticket.ccs) ? ticket.ccs : [],
    slaStatus: extras.liveSla ?? ticket.slaStatus,
    firstResponseDueAt: iso(ticket.firstResponseDueAt),
    dueAt: iso(ticket.dueAt),
    firstResponseAt: iso(ticket.firstResponseAt),
    resolvedAt: iso(ticket.resolvedAt),
    closedAt: iso(ticket.closedAt),
    createdAt: iso(ticket.createdAt),
    updatedAt: iso(ticket.updatedAt),
    customerName: extras.customerName ?? null,
    customerEmail: extras.customerEmail ?? null,
    assigneeName: extras.assigneeName ?? null,
    groupName: extras.groupName ?? null,
    departmentName: extras.departmentName ?? null,
  };
}

export type ApiListTicketRow = {
  ticket: Ticket;
  customerName?: string | null;
  customerEmail?: string | null;
  assigneeName?: string | null;
  teamName?: string | null;
  departmentName?: string | null;
  liveSla?: string | null;
};

export function serializeApiListRow(row: ApiListTicketRow) {
  return serializeApiTicket(row.ticket, {
    liveSla: row.liveSla,
    customerName: row.customerName,
    customerEmail: row.customerEmail,
    assigneeName: row.assigneeName,
    groupName: row.teamName,
    departmentName: row.departmentName,
  });
}

export function serializeApiCustomer(customer: Customer | null) {
  if (!customer) return null;
  return {
    id: customer.id,
    name: customer.name,
    email: customer.email ?? null,
    phone: customer.phone ?? null,
    company: customer.company ?? null,
  };
}

export function serializeApiMessage(message: Message) {
  return {
    id: message.id,
    ticketId: message.ticketId,
    authorType: message.authorType,
    authorId: message.authorId ?? null,
    authorName: message.authorName,
    body: message.body,
    isInternal: message.isInternal,
    toAddresses: Array.isArray(message.toAddresses) ? message.toAddresses : [],
    ccAddresses: Array.isArray(message.ccAddresses) ? message.ccAddresses : [],
    attachments: Array.isArray(message.attachments) ? message.attachments : [],
    createdAt: iso(message.createdAt),
  };
}

export function serializeApiEvent(event: TicketEvent) {
  return {
    id: event.id,
    ticketId: event.ticketId,
    type: event.type,
    actorName: event.actorName ?? null,
    message: event.message,
    createdAt: iso(event.createdAt),
  };
}

export type ApiTicketDetailSource = {
  ticket: Ticket;
  customer: Customer | null;
  assigneeName: string | null;
  teamName: string | null;
  departmentName: string | null;
  messages: Message[];
  events: TicketEvent[];
  followers: Array<{ id: string; name: string }>;
  liveSla: string | null;
};

export function serializeApiTicketDetail(data: ApiTicketDetailSource) {
  return {
    ticket: serializeApiTicket(data.ticket, {
      liveSla: data.liveSla,
      customerName: data.customer?.name ?? null,
      customerEmail: data.customer?.email ?? null,
      assigneeName: data.assigneeName,
      groupName: data.teamName,
      departmentName: data.departmentName,
    }),
    customer: serializeApiCustomer(data.customer),
    messages: data.messages.map(serializeApiMessage),
    events: data.events.map(serializeApiEvent),
    followers: data.followers.map((f) => ({ id: f.id, name: f.name })),
  };
}
