/**
 * outbound webhook event catalogue and pure mapping helpers.
 *
 * Kept free of Node-only imports so client components can render event labels
 * and subscription choices (see `src/components/webhooks-manager.tsx`).
 */

export const WEBHOOK_EVENTS = [
  "ticket.created",
  "ticket.updated",
  "ticket.replied",
  "ticket.note_added",
  "ticket.customer_replied",
  "ticket.reopened",
  "ticket.transferred",
  "ticket.sla_at_risk",
  "ticket.sla_breached",
  "ticket.automation",
] as const;

export type WebhookEventName = (typeof WEBHOOK_EVENTS)[number];

export const WEBHOOK_EVENT_LABELS: Record<WebhookEventName, string> = {
  "ticket.created": "Ticket created",
  "ticket.updated": "Ticket updated",
  "ticket.replied": "Agent replied",
  "ticket.note_added": "Internal note added",
  "ticket.customer_replied": "Customer replied",
  "ticket.reopened": "Ticket reopened",
  "ticket.transferred": "Ticket transferred",
  "ticket.sla_at_risk": "SLA at risk",
  "ticket.sla_breached": "SLA breached",
  "ticket.automation": "Automation rule ran",
};

export const WEBHOOK_WILDCARD = "*";
export const WEBHOOK_TEST_EVENT = "webhook.test";

const TICKET_EVENT_MAP: Record<string, WebhookEventName> = {
  created: "ticket.created",
  updated: "ticket.updated",
  reply: "ticket.replied",
  note: "ticket.note_added",
  customer_reply: "ticket.customer_replied",
  reopened: "ticket.reopened",
  transferred: "ticket.transferred",
  automation: "ticket.automation",
};

/** Maps an internal ticket-event type (+ meta) to the public webhook event name. */
export function webhookEventForTicketEvent(
  type: string,
  meta?: Record<string, unknown> | null,
): string | null {
  if (type === "sla") {
    const kinds = Array.isArray(meta?.kinds) ? meta.kinds.map(String) : [];
    return kinds.some((k) => k.endsWith("_breached"))
      ? "ticket.sla_breached"
      : "ticket.sla_at_risk";
  }
  return TICKET_EVENT_MAP[type] ?? null;
}

/** True when a webhook's subscription list matches the event (or is the wildcard). */
export function webhookMatchesEvent(
  subscribed: unknown,
  eventType: string,
): boolean {
  if (!Array.isArray(subscribed)) return false;
  return (
    subscribed.includes(WEBHOOK_WILDCARD) || subscribed.includes(eventType)
  );
}

/** Normalises a create/update payload's event list; returns null when invalid. */
export function normalizeWebhookEvents(input: unknown): string[] | null {
  if (!Array.isArray(input) || input.length === 0) return null;
  const allowed = new Set<string>([...WEBHOOK_EVENTS, WEBHOOK_WILDCARD]);
  const out = new Set<string>();
  for (const raw of input) {
    if (typeof raw !== "string") return null;
    const value = raw.trim();
    if (!allowed.has(value)) return null;
    out.add(value);
  }
  return out.size ? [...out] : null;
}
