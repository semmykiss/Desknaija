/**
 * WhatsApp bot triage menu (Phase 5).
 *
 * When a new WhatsApp conversation starts and the tenant's bot is enabled
 * (default on), the customer immediately receives an editable menu such as:
 *
 *   1. Sales
 *   2. Support
 *   3. Accounts
 *   4. Talk to an agent
 *
 * Replies are triaged:
 *  - a handover keyword ("4", "agent", "human", case-insensitive) or the
 *    configured menu key hands the conversation to a human agent,
 *  - a menu option records the customer's choice on the ticket,
 *  - unrecognised replies count up; after the configured limit (default 2)
 *    the conversation is handed over automatically.
 *
 * Bot state lives in `tickets.metadata.whatsappBot` so it is durable,
 * tenant-isolated and travels with the active conversation. All outbound
 * bot messages go through the existing durable outbound ledger, and the bot
 * never messages a contact who has opted out (STOP).
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { channelConnections, tenants, tickets } from "@/lib/db/schema";
import { writeAudit } from "@/lib/audit";
import {
  isWhatsAppContactOptedOut,
} from "@/lib/services/whatsapp-consent";
import {
  type WhatsAppBotSettings,
} from "@/lib/channels/whatsapp-settings";
import { getSettings } from "@/lib/settings";
import {
  insertQueuedWhatsAppMessage,
  normalizeWhatsAppAddress,
} from "@/lib/channels/whatsapp-outbound";
import { addTicketEvent, notifyUsers } from "@/lib/services/events";
import { listSupervisorIds } from "@/lib/services/whatsapp-routing";

/* -------------------------------------------------------------------------- */
/* Pure helpers (unit tested)                                                 */
/* -------------------------------------------------------------------------- */

export type WhatsAppBotState = {
  /** menu = awaiting a triage reply; collected = choice recorded; handed_off = human takes over. */
  stage: "menu" | "collected" | "handed_off";
  unrecognized: number;
  choice: { key: string; label: string } | null;
  updatedAt: string;
};

export type WhatsAppBotReplyAction =
  | { kind: "handover"; keyword: string }
  | { kind: "choice"; key: string; label: string }
  | { kind: "unrecognized" };

/** Build the menu message body from the tenant's bot settings. Pure. */
export function buildWhatsAppBotMenuMessage(
  bot: WhatsAppBotSettings,
): string {
  const lines = bot.menu.map((item) => `${item.key}. ${item.label}`);
  // Keywords that are not menu keys (e.g. "agent"/"human") are worth
  // mentioning explicitly; menu keys are already visible as numbers.
  const extra = bot.handoverKeywords.filter(
    (keyword) => !bot.menu.some((item) => item.key === keyword),
  );
  const hints = extra.length
    ? `Reply with a number, or type "${extra[0]}" to talk to a human.`
    : "Reply with a number.";
  return [
    "Thanks for reaching out! How can we help you today?",
    "",
    ...lines,
    "",
    hints,
  ].join("\n");
}

/**
 * Classify a customer reply against the bot menu. Whole-message,
 * case-insensitive. Pure.
 */
export function parseWhatsAppBotReply(
  body: string,
  bot: WhatsAppBotSettings,
): WhatsAppBotReplyAction {
  const normalised = body.trim().toLowerCase().replace(/\s+/g, " ");
  if (!normalised) return { kind: "unrecognized" };
  if (bot.handoverKeywords.includes(normalised)) {
    return { kind: "handover", keyword: normalised };
  }
  const item = bot.menu.find((entry) => entry.key === normalised);
  if (item) return { kind: "choice", key: item.key, label: item.label };
  // A menu label typed in full also counts as that choice.
  const byLabel = bot.menu.find(
    (entry) => entry.label.toLowerCase() === normalised,
  );
  if (byLabel) {
    return { kind: "choice", key: byLabel.key, label: byLabel.label };
  }
  return { kind: "unrecognized" };
}

/** Read bot state from ticket metadata. Pure. */
export function whatsappBotStateFromMetadata(
  metadata: Record<string, unknown> | null | undefined,
): WhatsAppBotState | null {
  const raw = (metadata ?? {}).whatsappBot;
  if (!raw || typeof raw !== "object") return null;
  const state = raw as Record<string, unknown>;
  const stage = state.stage;
  if (stage !== "menu" && stage !== "collected" && stage !== "handed_off") {
    return null;
  }
  const unrecognized =
    typeof state.unrecognized === "number" &&
    Number.isInteger(state.unrecognized) &&
    state.unrecognized >= 0
      ? state.unrecognized
      : 0;
  const choiceRaw = state.choice;
  const choice =
    choiceRaw && typeof choiceRaw === "object"
      ? {
          key: String(
            (choiceRaw as Record<string, unknown>).key ?? "",
          ),
          label: String(
            (choiceRaw as Record<string, unknown>).label ?? "",
          ),
        }
      : null;
  return {
    stage,
    unrecognized,
    choice: choice && choice.key && choice.label ? choice : null,
    updatedAt:
      typeof state.updatedAt === "string" ? state.updatedAt : new Date(0).toISOString(),
  };
}

/**
 * Decide the next bot state + outbound action for an inbound reply while the
 * menu stage is active. Pure.
 */
export function decideWhatsAppBotReply(args: {
  body: string;
  bot: WhatsAppBotSettings;
  state: WhatsAppBotState;
}): {
  action: WhatsAppBotReplyAction;
  nextState: WhatsAppBotState;
  handoverReason: "keyword" | "unrecognized_limit" | null;
  message: string | null;
} {
  const { bot, state } = args;
  const action = parseWhatsAppBotReply(args.body, bot);
  const now = new Date().toISOString();
  if (action.kind === "handover") {
    return {
      action,
      nextState: { ...state, stage: "handed_off", updatedAt: now },
      handoverReason: "keyword",
      message:
        "Connecting you to a team member. Someone will reply here shortly.",
    };
  }
  if (action.kind === "choice") {
    return {
      action,
      nextState: {
        ...state,
        stage: "collected",
        choice: { key: action.key, label: action.label },
        updatedAt: now,
      },
      handoverReason: null,
      message: `Thanks — I've noted this is about ${action.label}. A team member will help you shortly.`,
    };
  }
  const unrecognized = state.unrecognized + 1;
  if (unrecognized >= bot.unrecognizedLimit) {
    return {
      action,
      nextState: { ...state, unrecognized, stage: "handed_off", updatedAt: now },
      handoverReason: "unrecognized_limit",
      message:
        "Connecting you to a team member. Someone will reply here shortly.",
    };
  }
  return {
    action,
    nextState: { ...state, unrecognized, updatedAt: now },
    handoverReason: null,
    message: buildWhatsAppBotMenuMessage(bot),
  };
}

/* -------------------------------------------------------------------------- */
/* Database orchestration                                                     */
/* -------------------------------------------------------------------------- */

export type WhatsAppBotResult = {
  acted: boolean;
  reason:
    | "disabled"
    | "consent_opt_out"
    | "menu_sent"
    | "handover"
    | "choice"
    | "menu_resent"
    | "already_triaged"
    | "no_state"
    | "error";
  stage?: WhatsAppBotState["stage"];
};

async function queueBotMessage(args: {
  tenantId: string;
  connectionId: string;
  ticketId: string;
  waId: string;
  body: string;
}): Promise<void> {
  const [connection] = await db
    .select({ address: channelConnections.address })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, args.connectionId),
        eq(channelConnections.tenantId, args.tenantId),
      ),
    )
    .limit(1);
  await insertQueuedWhatsAppMessage({
    tenantId: args.tenantId,
    ticketId: args.ticketId,
    connectionId: args.connectionId,
    to: args.waId,
    fromWaId: connection?.address
      ? normalizeWhatsAppAddress(connection.address)
      : null,
    body: args.body,
    messageType: "text",
  });
}

async function notifyHandover(args: {
  tenantId: string;
  ticketId: string;
  ticketNumber: number;
  assigneeId: string | null;
  reason: "keyword" | "unrecognized_limit";
}): Promise<void> {
  const userIds = args.assigneeId
    ? [args.assigneeId]
    : await listSupervisorIds(args.tenantId);
  await notifyUsers(args.tenantId, userIds, {
    title: `WhatsApp ticket #${args.ticketNumber} handed to a human`,
    body:
      args.reason === "keyword"
        ? "The customer asked for a human agent."
        : "The customer's replies were not understood by the assistant.",
    type: "ticket",
    link: `/dashboard/tickets/${args.ticketId}`,
  });
}

/**
 * Apply the triage bot to one inbound message on a WhatsApp ticket.
 * Never throws for optional side effects; returns what happened so the
 * ingest summary can report it.
 */
export async function applyWhatsAppBotToInbound(args: {
  tenantId: string;
  connectionId: string;
  ticketId: string;
  waId: string;
  body: string;
  isNewTicket: boolean;
  now?: Date;
}): Promise<WhatsAppBotResult> {
  const { tenantId, connectionId, ticketId, waId } = args;
  const now = args.now ?? new Date();

  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  const bot = getSettings(tenant?.settings).whatsapp.bot;
  if (!bot.enabled) return { acted: false, reason: "disabled" };

  const [ticket] = await db
    .select({
      id: tickets.id,
      number: tickets.number,
      metadata: tickets.metadata,
      assigneeId: tickets.assigneeId,
    })
    .from(tickets)
    .where(and(eq(tickets.id, ticketId), eq(tickets.tenantId, tenantId)))
    .limit(1);
  if (!ticket) return { acted: false, reason: "error" };

  const state = whatsappBotStateFromMetadata(ticket.metadata);
  if (state?.stage === "collected" || state?.stage === "handed_off") {
    return { acted: false, reason: "already_triaged", stage: state.stage };
  }
  // Replies on tickets that never ran the bot (created while disabled or
  // before Phase 5) are left to the humans; the menu starts new conversations.
  if (!args.isNewTicket && !state) {
    return { acted: false, reason: "no_state" };
  }

  // The bot never messages a contact who has opted out (STOP).
  if (
    await isWhatsAppContactOptedOut({ tenantId, connectionId, waId })
  ) {
    return { acted: false, reason: "consent_opt_out" };
  }

  const writeState = async (next: WhatsAppBotState): Promise<void> => {
    const metadata = {
      ...((ticket.metadata ?? {}) as Record<string, unknown>),
      whatsappBot: next,
    };
    await db
      .update(tickets)
      .set({ metadata, updatedAt: now })
      .where(and(eq(tickets.id, ticketId), eq(tickets.tenantId, tenantId)));
  };

  try {
    // New conversation: send the menu.
    if (args.isNewTicket || !state) {
      const next: WhatsAppBotState = {
        stage: "menu",
        unrecognized: 0,
        choice: null,
        updatedAt: now.toISOString(),
      };
      await writeState(next);
      await queueBotMessage({
        tenantId,
        connectionId,
        ticketId,
        waId,
        body: buildWhatsAppBotMenuMessage(bot),
      });
      await addTicketEvent({
        tenantId,
        ticketId,
        type: "bot_menu",
        actorName: "WhatsApp assistant",
        message: "sent the triage menu to the customer",
        meta: { stage: "menu" },
        createdAt: now,
      }).catch(() => {});
      return { acted: true, reason: "menu_sent", stage: "menu" };
    }

    // Existing menu stage: triage the reply.
    const decision = decideWhatsAppBotReply({
      body: args.body,
      bot,
      state,
    });
    await writeState(decision.nextState);

    if (decision.handoverReason) {
      await addTicketEvent({
        tenantId,
        ticketId,
        type: "bot_handover",
        actorName: "WhatsApp assistant",
        message:
          decision.handoverReason === "keyword"
            ? "handed the conversation to a human agent at the customer's request"
            : "handed the conversation to a human agent after unrecognised replies",
        meta: { reason: decision.handoverReason },
        createdAt: now,
      }).catch(() => {});
      await writeAudit({
        tenantId,
        actorName: "WhatsApp assistant",
        action: "ticket.whatsapp_bot_handover",
        entityType: "ticket",
        entityId: ticketId,
        details: { reason: decision.handoverReason, connectionId },
      });
      if (decision.message) {
        await queueBotMessage({
          tenantId,
          connectionId,
          ticketId,
          waId,
          body: decision.message,
        });
      }
      await notifyHandover({
        tenantId,
        ticketId,
        ticketNumber: ticket.number,
        assigneeId: ticket.assigneeId,
        reason: decision.handoverReason,
      }).catch(() => {});
      return { acted: true, reason: "handover", stage: "handed_off" };
    }

    if (decision.nextState.stage === "collected") {
      await addTicketEvent({
        tenantId,
        ticketId,
        type: "bot_choice",
        actorName: "WhatsApp assistant",
        message: `recorded the customer's menu choice: ${decision.nextState.choice?.label ?? ""}`,
        meta: { choice: decision.nextState.choice },
        createdAt: now,
      }).catch(() => {});
      if (decision.message) {
        await queueBotMessage({
          tenantId,
          connectionId,
          ticketId,
          waId,
          body: decision.message,
        });
      }
      return { acted: true, reason: "choice", stage: "collected" };
    }

    // Unrecognised but under the limit: resend the menu.
    if (decision.message) {
      await queueBotMessage({
        tenantId,
        connectionId,
        ticketId,
        waId,
        body: decision.message,
      });
    }
    return { acted: true, reason: "menu_resent", stage: "menu" };
  } catch (error) {
    console.error("WhatsApp bot triage failed", error);
    return { acted: false, reason: "error" };
  }
}
