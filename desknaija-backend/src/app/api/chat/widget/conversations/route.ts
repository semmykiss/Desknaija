import { NextResponse } from "next/server";
import { getOrCreateVisitor, createConversation } from "@/lib/services/chat";
import { resolveTenantId, DEFAULT_TENANT_SLUG } from "@/lib/tenants";
import { isTenantBlocked } from "@/lib/services/licenses";
import { markActive } from "@/lib/chat-presence";
import { visitorPresenceKey } from "@/lib/chat-stream";
import { clientIpFromHeaders } from "@/lib/http/client-ip";
import { z } from "zod";

const body = z.object({
  sessionId: z.string().min(1),
  name: z.string().max(200).optional(),
  email: z.string().email().max(320).optional(),
  subject: z.string().max(300).optional(),
  initialMessage: z.string().min(1).max(5000).optional(),
  offline: z.boolean().optional(),
  device: z.string().max(100).optional(),
  browser: z.string().max(100).optional(),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
});

export async function POST(req: Request) {
  const tenantId = await resolveTenantId(
    req.headers.get("x-desknija-tenant") ?? DEFAULT_TENANT_SLUG,
  );
  if (!tenantId)
    return NextResponse.json({ error: "Unknown tenant" }, { status: 400 });
  if (await isTenantBlocked(tenantId)) {
    return NextResponse.json(
      { error: "This workspace is temporarily unavailable." },
      { status: 503 },
    );
  }

  const parsed = body.safeParse(await req.json());
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  // Ensure visitor exists
  const visitor = await getOrCreateVisitor({
    tenantId,
    sessionId: parsed.data.sessionId,
    name: parsed.data.name ?? null,
    email: parsed.data.email ?? null,
    device: parsed.data.device ?? null,
    browser: parsed.data.browser ?? null,
    ipAddress: clientIpFromHeaders(req.headers),
    metadata: {
      ...parsed.data.metadata,
      context: {
        ...((parsed.data.metadata.context as Record<string, unknown>) ?? {}),
        capturedAt: new Date().toISOString(),
      },
    },
  });

  // Create conversation (flagged offline when the visitor left a message outside hours)
  const conversation = await createConversation({
    tenantId,
    visitorId: visitor.id,
    subject: parsed.data.subject,
    offline: parsed.data.offline ?? false,
  });

  // Tier 2: route the new conversation via the tenant's rules (keyword / URL
  // -> department + round-robin to an online agent). Best-effort: an outage in
  // routing must never fail conversation creation.
  const context =
    (parsed.data.metadata.context as Record<string, unknown> | undefined) ?? {};
  const signal = {
    message: parsed.data.initialMessage ?? parsed.data.subject ?? null,
    pageUrl: typeof context.currentUrl === "string" ? context.currentUrl : null,
  };
  const { resolveChatAssignment, applyRoutingAssignment } =
    await import("@/lib/services/chat-routing");
  const decision = await resolveChatAssignment(
    tenantId,
    conversation.id,
    signal,
  ).catch(() => null);
  let routedConversation = conversation;
  if (decision?.assignedTo) {
    const assigned = await applyRoutingAssignment({
      tenantId,
      conversationId: conversation.id,
      decision,
    }).catch((e) => {
      console.error("chat routing assignment failed", e);
      return null;
    });
    if (assigned) routedConversation = assigned;
  }

  // Alert the rest of the team too, so agents outside the chat inbox still see
  // the new conversation in their notifications and can jump to it.
  try {
    const { notifyAgents } = await import("@/lib/services/events");
    const who = parsed.data.name ?? visitor.name ?? "A visitor";
    if (routedConversation.assigneeId) {
      await notifyAgents(
        tenantId,
        {
          title: "New live chat",
          body: `${who} started a chat.`,
          type: "chat",
          link: `/dashboard/chat/${conversation.id}`,
        },
        [routedConversation.assigneeId],
      );
    } else {
      await notifyAgents(tenantId, {
        title: "New live chat waiting",
        body: `${who} started a chat and nobody is online to take it yet.`,
        type: "chat",
        link: `/dashboard/chat/${conversation.id}`,
      });
    }
  } catch (e) {
    console.error("chat new-chat notification failed", e);
  }

  // Create the initial message from the customer when supplied
  if (parsed.data.initialMessage) {
    await import("@/lib/services/chat").then(({ createMessage }) =>
      createMessage({
        tenantId,
        conversationId: conversation.id,
        authorType: "customer",
        authorId: visitor.id,
        authorName: parsed.data.name ?? visitor.name ?? "Visitor",
        body: parsed.data.initialMessage as string,
      }),
    );
  }

  markActive(visitorPresenceKey(tenantId, parsed.data.sessionId));
  return NextResponse.json(
    { visitor, conversation: routedConversation },
    { status: 201 },
  );
}
