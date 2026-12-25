/**
 * AI copilot service.
 *
 * All generation goes through `runCompletion`, which enforces the feature flag
 * (callers also gate routes), records an `ai_interactions` row (metadata only,
 * no prompt/draft content) and maps provider failures to a 502 ServiceError.
 * Generated text is returned for the agent to review - nothing is ever sent or
 * persisted automatically.
 */
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  aiInteractions,
  chatConversations,
  chatMessages,
  kbArticles,
  tenants,
} from "@/lib/db/schema";
import { writeAudit } from "@/lib/audit";
import { canAccessConversation } from "@/lib/authz/chat";
import { canAccessTicket, hasPermission, type Actor } from "@/lib/authz/policy";
import { isFeatureEnabled } from "@/lib/features";
import {
  aiComplete,
  AiProviderError,
  publicAiConfig,
  resolveAiConfig,
  type AiMessage,
  type AiTask,
  type AiUsage,
} from "@/lib/ai/provider";
import {
  aiRateLimitPerWindow,
  AI_RATE_WINDOW_MS,
  checkAiRateLimit,
} from "@/lib/ai/rate-limit";
import {
  chatReplyMessages,
  clampText,
  fallbackChatReply,
  fallbackKbAnswer,
  fallbackTicketReply,
  fallbackTicketSummary,
  kbAnswerMessages,
  matchKb,
  mergeTicketHistory,
  normalizeTone,
  parseSummary,
  publicSources,
  redactSensitive,
  sanitizeInstruction,
  ticketReplyMessages,
  ticketSummaryMessages,
  type ChatAssistMessage,
  type KbSource,
  type TicketAssistInput,
  type TicketAssistMessage,
} from "@/lib/ai/prompts";
import { getConversation, listMessages } from "./chat";
import { getTicket } from "./tickets";
import { ServiceError } from "./errors";

export type AiMode = "live" | "mock";

async function tenantSettings(
  tenantId: string,
): Promise<Record<string, unknown> | null> {
  const [row] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  return row?.settings ?? null;
}

async function assertAiEnabled(tenantId: string): Promise<void> {
  const settings = await tenantSettings(tenantId);
  if (!settings || !isFeatureEnabled("aiCopilot", settings)) {
    throw new ServiceError(
      404,
      "Reply suggestions are not enabled for this workspace",
    );
  }
}

function enforceRateLimit(actor: Actor, task: AiTask): void {
  const limit = aiRateLimitPerWindow();
  const result = checkAiRateLimit(`${actor.tenantId}:${actor.userId}:${task}`, {
    limit,
  });
  if (!result.allowed) {
    const mins = Math.max(1, Math.ceil((result.resetAt - Date.now()) / 60_000));
    throw new ServiceError(
      429,
      `Suggestion limit reached. Please wait about ${mins} minute(s) and try again.`,
    );
  }
}

export async function getAiStatus(actor: Actor) {
  const settings = await tenantSettings(actor.tenantId);
  const enabled = !!settings && isFeatureEnabled("aiCopilot", settings);
  const config = resolveAiConfig();
  return {
    enabled,
    ...publicAiConfig(config),
    rateLimit: {
      requests: aiRateLimitPerWindow(),
      windowMinutes: Math.round(AI_RATE_WINDOW_MS / 60_000),
    },
    capabilities: ["ticket_reply", "ticket_summary", "chat_reply", "kb_answer"],
  };
}

async function loadKb(
  tenantId: string,
  query: string,
  limit = 4,
): Promise<KbSource[]> {
  const articles = await db
    .select({
      id: kbArticles.id,
      title: kbArticles.title,
      slug: kbArticles.slug,
      body: kbArticles.body,
    })
    .from(kbArticles)
    .where(
      and(eq(kbArticles.tenantId, tenantId), eq(kbArticles.published, true)),
    )
    .limit(200);
  return matchKb(redactSensitive(query), articles, limit);
}

async function logInteraction(params: {
  tenantId: string;
  userId: string;
  kind: AiTask;
  entityType: string | null;
  entityId: string | null;
  provider: string;
  model: string | null;
  status: "succeeded" | "failed";
  error?: string | null;
  latencyMs?: number | null;
  usage?: AiUsage;
  sourceIds?: string[];
}): Promise<void> {
  try {
    await db.insert(aiInteractions).values({
      tenantId: params.tenantId,
      userId: params.userId,
      kind: params.kind,
      entityType: params.entityType,
      entityId: params.entityId,
      provider: params.provider,
      model: params.model,
      status: params.status,
      error: params.error ? params.error.slice(0, 300) : null,
      latencyMs: params.latencyMs ?? null,
      promptTokens: params.usage?.promptTokens ?? null,
      completionTokens: params.usage?.completionTokens ?? null,
      sourceCount: params.sourceIds?.length ?? 0,
      sourceIds: params.sourceIds ?? [],
    });
  } catch (err) {
    console.error("ai interaction log failed", err);
  }
}

async function runCompletion(params: {
  task: AiTask;
  actor: Actor;
  entityType: string | null;
  entityId: string | null;
  messages: AiMessage[];
  mockText: string;
  sourceIds: string[];
  maxTokens?: number;
  temperature?: number;
}) {
  const config = resolveAiConfig();
  const started = Date.now();
  try {
    const completion = await aiComplete(
      {
        task: params.task,
        messages: params.messages,
        mockText: params.mockText,
        maxTokens: params.maxTokens,
        temperature: params.temperature,
      },
      { config },
    );
    const latencyMs = Date.now() - started;
    await logInteraction({
      tenantId: params.actor.tenantId,
      userId: params.actor.userId,
      kind: params.task,
      entityType: params.entityType,
      entityId: params.entityId,
      provider: completion.provider,
      model: completion.model,
      status: "succeeded",
      latencyMs,
      usage: completion.usage,
      sourceIds: params.sourceIds,
    });
    return {
      text: completion.text,
      provider: completion.provider as
        AiMode | "openai" | "anthropic" | "ollama",
      model: completion.model,
      mode: (completion.provider === "mock" ? "mock" : "live") as AiMode,
      usage: completion.usage,
      latencyMs,
    };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const message = err instanceof Error ? err.message : "AI provider error";
    await logInteraction({
      tenantId: params.actor.tenantId,
      userId: params.actor.userId,
      kind: params.task,
      entityType: params.entityType,
      entityId: params.entityId,
      provider: config.provider,
      model: config.model,
      status: "failed",
      error: message,
      latencyMs,
      sourceIds: params.sourceIds,
    });
    if (err instanceof AiProviderError) {
      throw new ServiceError(
        502,
        "The suggestion service could not complete this request. Please try again.",
      );
    }
    throw err;
  }
}

function ticketKbQuery(input: {
  subject: string;
  messages: Array<{ authorType: string; body: string; isInternal: boolean }>;
  extra?: string;
}): string {
  const customerText = input.messages
    .filter((m) => m.authorType === "customer" && !m.isInternal)
    .slice(-3)
    .map((m) => m.body)
    .join(" ");
  return `${input.subject} ${customerText} ${input.extra ?? ""}`.slice(0, 4000);
}

async function linkedChatMessages(
  tenantId: string,
  ticketId: string,
): Promise<TicketAssistMessage[]> {
  const [conversation] = await db
    .select({ id: chatConversations.id })
    .from(chatConversations)
    .where(
      and(
        eq(chatConversations.tenantId, tenantId),
        eq(chatConversations.ticketId, ticketId),
      ),
    )
    .orderBy(asc(chatConversations.createdAt))
    .limit(1);
  if (!conversation) return [];
  const rows = await db
    .select({
      authorType: chatMessages.authorType,
      authorName: chatMessages.authorName,
      body: chatMessages.body,
      isInternal: chatMessages.isInternal,
      createdAt: chatMessages.createdAt,
    })
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.tenantId, tenantId),
        eq(chatMessages.conversationId, conversation.id),
      ),
    )
    .orderBy(asc(chatMessages.createdAt))
    .limit(200);
  return rows;
}

export async function suggestTicketReply(
  actor: Actor,
  ticketId: string,
  input: { instruction?: string; tone?: string } = {},
) {
  await assertAiEnabled(actor.tenantId);
  enforceRateLimit(actor, "ticket_reply");

  const data = await getTicket(actor.tenantId, ticketId, actor);
  if (!data) throw new ServiceError(404, "Ticket not found");
  if (
    !canAccessTicket(
      actor,
      data.ticket,
      data.departmentRestricted === true,
      "ticket.reply",
    )
  ) {
    throw new ServiceError(403, "Missing permission: ticket.reply");
  }

  const tone = normalizeTone(input.tone);
  const instructions = sanitizeInstruction(input.instruction);
  const history = mergeTicketHistory(
    data.messages,
    await linkedChatMessages(actor.tenantId, ticketId),
  );
  const kb = await loadKb(
    actor.tenantId,
    ticketKbQuery({
      subject: data.ticket.subject,
      messages: history,
      extra: instructions,
    }),
    4,
  );
  const contextInput: TicketAssistInput = {
    ticket: data.ticket,
    customer: data.customer,
    messages: history,
    kb,
    instructions,
    tone,
  };

  const result = await runCompletion({
    task: "ticket_reply",
    actor,
    entityType: "ticket",
    entityId: data.ticket.id,
    messages: ticketReplyMessages(contextInput),
    mockText: fallbackTicketReply(contextInput),
    sourceIds: kb.map((k) => k.id),
  });

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "ai.reply_suggested",
    entityType: "ticket",
    entityId: data.ticket.id,
    details: {
      ticketNumber: data.ticket.number,
      tone,
      provider: result.provider,
      model: result.model,
      sourceIds: kb.map((k) => k.id),
      latencyMs: result.latencyMs,
    },
  });

  return {
    draft: result.text.trim(),
    tone,
    sources: publicSources(kb),
    provider: result.provider,
    model: result.model,
    mode: result.mode,
    usage: result.usage,
    latencyMs: result.latencyMs,
  };
}

export async function summarizeTicket(actor: Actor, ticketId: string) {
  await assertAiEnabled(actor.tenantId);
  enforceRateLimit(actor, "ticket_summary");

  const data = await getTicket(actor.tenantId, ticketId, actor);
  if (!data) throw new ServiceError(404, "Ticket not found");
  if (
    !canAccessTicket(
      actor,
      data.ticket,
      data.departmentRestricted === true,
      "ticket.view",
    )
  ) {
    throw new ServiceError(403, "Missing permission: ticket.view");
  }

  const history = mergeTicketHistory(
    data.messages,
    await linkedChatMessages(actor.tenantId, ticketId),
  );
  const kb = await loadKb(
    actor.tenantId,
    ticketKbQuery({ subject: data.ticket.subject, messages: history }),
    3,
  );
  const contextInput: TicketAssistInput = {
    ticket: data.ticket,
    customer: data.customer,
    messages: history,
    kb,
    tone: "friendly",
  };

  const result = await runCompletion({
    task: "ticket_summary",
    actor,
    entityType: "ticket",
    entityId: data.ticket.id,
    messages: ticketSummaryMessages(contextInput),
    mockText: fallbackTicketSummary(contextInput),
    sourceIds: kb.map((k) => k.id),
    maxTokens: 500,
  });

  const parsed = parseSummary(result.text);

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "ai.ticket_summarized",
    entityType: "ticket",
    entityId: data.ticket.id,
    details: {
      ticketNumber: data.ticket.number,
      provider: result.provider,
      model: result.model,
      sourceIds: kb.map((k) => k.id),
      latencyMs: result.latencyMs,
    },
  });

  return {
    ...parsed,
    sources: publicSources(kb),
    provider: result.provider,
    model: result.model,
    mode: result.mode,
    usage: result.usage,
    latencyMs: result.latencyMs,
  };
}

export async function suggestChatReply(
  actor: Actor,
  conversationId: string,
  input: { draft?: string; instruction?: string; tone?: string } = {},
) {
  await assertAiEnabled(actor.tenantId);
  enforceRateLimit(actor, "chat_reply");

  if (!hasPermission(actor, "chat.reply"))
    throw new ServiceError(403, "Missing permission: chat.reply");
  const row = await getConversation({
    tenantId: actor.tenantId,
    id: conversationId,
  });
  if (!row || !canAccessConversation(actor, row.conversation)) {
    throw new ServiceError(404, "Conversation not found");
  }

  const messages = await listMessages({
    tenantId: actor.tenantId,
    conversationId,
    limit: 100,
  });
  const draft = clampText(
    typeof input.draft === "string" ? input.draft : "",
    600,
  );
  const instructions = sanitizeInstruction(input.instruction);
  const tone = normalizeTone(input.tone);
  const lastVisitor = [...messages]
    .reverse()
    .find((m) => m.authorType === "customer");
  const query = [
    draft,
    lastVisitor?.body ?? "",
    row.conversation.subject ?? "",
    row.visitor?.name ?? "",
    instructions,
  ].join(" ");
  const kb = await loadKb(actor.tenantId, query, 4);

  const contextInput = {
    visitorName: row.visitor?.name ?? null,
    subject: row.conversation.subject ?? null,
    currentUrl:
      (
        row.visitor?.metadata as {
          context?: { currentUrl?: string | null };
        } | null
      )?.context?.currentUrl ?? null,
    messages: messages as ChatAssistMessage[],
    kb,
    draft,
    instructions,
    tone,
  };

  const result = await runCompletion({
    task: "chat_reply",
    actor,
    entityType: "chat_conversation",
    entityId: conversationId,
    messages: chatReplyMessages(contextInput),
    mockText: fallbackChatReply(contextInput),
    sourceIds: kb.map((k) => k.id),
    maxTokens: 500,
  });

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "ai.chat_draft",
    entityType: "chat_conversation",
    entityId: conversationId,
    details: {
      provider: result.provider,
      model: result.model,
      sourceIds: kb.map((k) => k.id),
      latencyMs: result.latencyMs,
    },
  });

  return {
    draft: result.text.trim(),
    tone,
    sources: publicSources(kb),
    provider: result.provider,
    model: result.model,
    mode: result.mode,
    usage: result.usage,
    latencyMs: result.latencyMs,
  };
}

export async function answerFromKb(actor: Actor, input: { question?: string }) {
  await assertAiEnabled(actor.tenantId);
  enforceRateLimit(actor, "kb_answer");
  if (!hasPermission(actor, "kb.view"))
    throw new ServiceError(403, "Missing permission: kb.view");

  const question = clampText(
    redactSensitive(sanitizeInstruction(input.question)),
    800,
  );
  if (question.length < 3) throw new ServiceError(400, "Question is too short");

  const kb = await loadKb(actor.tenantId, question, 3);
  if (!kb.length) {
    const config = resolveAiConfig();
    await logInteraction({
      tenantId: actor.tenantId,
      userId: actor.userId,
      kind: "kb_answer",
      entityType: "kb",
      entityId: null,
      provider: "none",
      model: null,
      status: "succeeded",
      latencyMs: 0,
      sourceIds: [],
    });
    return {
      answer: fallbackKbAnswer(question, []),
      found: false,
      sources: [],
      provider: "none",
      model: null,
      mode: publicAiConfig(config).mode,
      usage: {},
      latencyMs: 0,
    };
  }

  const result = await runCompletion({
    task: "kb_answer",
    actor,
    entityType: "kb",
    entityId: null,
    messages: kbAnswerMessages(question, kb),
    mockText: fallbackKbAnswer(question, kb),
    sourceIds: kb.map((k) => k.id),
    maxTokens: 500,
  });

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "ai.kb_answer",
    entityType: "kb",
    entityId: kb[0].id,
    details: {
      provider: result.provider,
      model: result.model,
      sourceIds: kb.map((k) => k.id),
      latencyMs: result.latencyMs,
    },
  });

  return {
    answer: result.text.trim(),
    found: true,
    sources: publicSources(kb),
    provider: result.provider,
    model: result.model,
    mode: result.mode,
    usage: result.usage,
    latencyMs: result.latencyMs,
  };
}
