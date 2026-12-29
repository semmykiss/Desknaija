import { db } from "@/lib/db";
import { ticketEvents, notifications, users, tenants } from "@/lib/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { enqueueTicketEventWebhooks } from "./webhooks";
import { getSettings } from "@/lib/settings";
import { appUrl, sendEmail } from "./email";
import { publishNotification } from "@/lib/chat-events";

/**
 * Appends a ticket timeline event and, when outbound webhooks are configured
 * for the tenant, queues one signed delivery per matching webhook.
 * Webhook queueing fails soft and never breaks the ticket operation.
 */
export async function addTicketEvent(params: {
  tenantId: string;
  ticketId: string;
  type: string;
  message: string;
  actorId?: string | null;
  actorName?: string | null;
  meta?: Record<string, unknown>;
  createdAt?: Date;
}) {
  const createdAt = params.createdAt ?? new Date();
  const [event] = await db
    .insert(ticketEvents)
    .values({
      tenantId: params.tenantId,
      ticketId: params.ticketId,
      type: params.type,
      actorId: params.actorId ?? null,
      actorName: params.actorName ?? null,
      message: params.message,
      meta: params.meta ?? {},
      createdAt,
    })
    .returning({ id: ticketEvents.id });

  if (event?.id) {
    await enqueueTicketEventWebhooks({
      tenantId: params.tenantId,
      ticketId: params.ticketId,
      eventId: event.id,
      localType: params.type,
      message: params.message,
      actorName: params.actorName ?? null,
      meta: params.meta,
      createdAt,
    });
  }
}

export async function notifyUsers(
  tenantId: string,
  userIds: string[],
  payload: { title: string; body?: string; type?: string; link?: string },
) {
  const unique = [...new Set(userIds.filter(Boolean))];
  if (!unique.length) return;
  const type = payload.type ?? "ticket";
  await db.insert(notifications).values(
    unique.map((userId) => ({
      tenantId,
      userId,
      title: payload.title,
      body: payload.body ?? null,
      type,
      link: payload.link ?? null,
    })),
  );
  try {
    publishNotification(tenantId, {
      userIds: unique,
      title: payload.title,
      body: payload.body ?? null,
      type,
      link: payload.link ?? null,
    });
  } catch {
    /* live push is best-effort; the row is already stored */
  }
  await emailAgentNotifications(tenantId, unique, payload);
}

/**
 * Optional email copy of in-app notifications for agents/admins, controlled by
 * Settings -> Email -> "Email agents when they receive a notification" (off by
 * default). Best-effort: a mail failure must never break the action that
 * triggered the notification.
 */
async function emailAgentNotifications(
  tenantId: string,
  userIds: string[],
  payload: { title: string; body?: string; type?: string; link?: string },
) {
  try {
    const [tenant] = await db
      .select({ name: tenants.name, settings: tenants.settings })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    const prefs = getSettings(tenant?.settings).email.notifications;
    if (!prefs.enabled || !prefs.agentNotifications) return;

    const recipients = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(
        and(
          eq(users.tenantId, tenantId),
          inArray(users.id, userIds),
          eq(users.isActive, true),
        ),
      );

    const rawLink = payload.link ?? "/dashboard";
    const link = /^https?:\/\//i.test(rawLink)
      ? rawLink
      : `${appUrl()}${rawLink.startsWith("/") ? "" : "/"}${rawLink}`;
    const workspace = tenant?.name ?? "DeskNaija";

    for (const recipient of recipients) {
      if (!recipient.email) continue;
      const subject = `[${workspace}] ${payload.title}`.slice(0, 400);
      const eyebrow =
        ({
          reply: "New reply",
          assignment: "Ticket assigned",
          automation: "Automation",
          workflow: "Workflow",
          ticket: "Ticket update",
          task: "Task update",
          mention: "Mention",
        })[payload.type ?? ""] ?? "New notification";
      await sendEmail({
        tenantId,
        to: recipient.email,
        subject,
        content: {
          eyebrow,
          heading: payload.title,
          preheader: payload.body
            ? `${payload.title} — ${payload.body}`
            : payload.title,
          greeting: `Hi ${recipient.name || "there"},`,
          paragraphs: payload.body
            ? [payload.body]
            : ["There's a new update waiting for you in your workspace."],
          cta: { label: "Open in DeskNaija", url: link },
          footnote:
            "You're receiving this because email notifications for agents are enabled in your workspace settings.",
        },
        kind: "agent_notification",
      });
    }
  } catch (e) {
    console.error("Failed to email agent notifications", e);
  }
}

export async function getAgentIds(tenantId: string): Promise<string[]> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenantId),
        inArray(users.role, ["owner", "admin", "agent"]),
      ),
    );
  return rows.map((r) => r.id);
}

export async function notifyAgents(
  tenantId: string,
  payload: { title: string; body?: string; type?: string; link?: string },
  exceptIds: string[] = [],
) {
  const ids = (await getAgentIds(tenantId)).filter(
    (id) => !exceptIds.includes(id),
  );
  await notifyUsers(tenantId, ids, payload);
}
