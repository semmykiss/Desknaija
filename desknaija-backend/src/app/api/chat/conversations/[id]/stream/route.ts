import { getSession } from "@/lib/auth/session";
import { resolveActor } from "@/lib/authz/actor";
import { hasPermission, hasTenantScope } from "@/lib/authz/policy";
import { subscribe, subscribeConversation } from "@/lib/chat-events";
import { resolveTenantId, DEFAULT_TENANT_SLUG } from "@/lib/tenants";
import { getConversation } from "@/lib/services/chat";
import { isUuid } from "@/lib/authz/actor";
import {
  SSE_HEADERS,
  SSE_HEARTBEAT,
  encodeSseEvent,
  parseLastEventId,
} from "@/lib/chat-stream";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Server-Sent Events stream for a live conversation.
 *
 * Agent clients authenticate with a NextAuth session (and must hold
 * `chat.view` plus access to the conversation); widget clients pass
 * `sessionId` as a query param plus the tenant header. In both cases we verify
 * the caller has access to the conversation before streaming.
 *
 * Message, status and typing events are assigned monotonic ids so an
 * EventSource reconnect with `Last-Event-ID` replays anything it missed.
 * Call signaling uses the unbuffered bus because its own idempotent signal
 * fetch already covers reconnects.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id)) return new Response("Not found", { status: 404 });
  const { searchParams } = new URL(req.url);
  const sessionId = searchParams.get("sessionId");
  const session = await getSession();

  // Determine tenant + verify access
  let tenantId: string | null = null;
  let actorId: string | null = null;
  let tenantWide = false;
  if (session?.user) {
    const actor = await resolveActor(session.user.id);
    if (!actor) return new Response("Unauthorized", { status: 401 });
    if (!hasPermission(actor, "chat.view"))
      return new Response("Forbidden", { status: 403 });
    tenantId = actor.tenantId;
    actorId = actor.userId;
    tenantWide = hasTenantScope(actor, "chat.view");
  } else if (sessionId) {
    // EventSource cannot set headers, so widget SSE clients may pass the tenant
    // slug as a query param in addition to the x-desknija-tenant header.
    tenantId = await resolveTenantId(
      req.headers.get("x-desknija-tenant") ??
        searchParams.get("tenant") ??
        DEFAULT_TENANT_SLUG,
    );
  }
  if (!tenantId) return new Response("Unauthorized", { status: 401 });

  const conv = await getConversation({ tenantId, id });
  if (!conv) return new Response("Not found", { status: 404 });

  if (actorId) {
    const convRow = conv.conversation;
    if (
      !tenantWide &&
      convRow.assigneeId !== null &&
      convRow.assigneeId !== actorId
    ) {
      return new Response("Forbidden", { status: 403 });
    }
  } else if (sessionId) {
    // For widget callers, ensure the sessionId belongs to this conversation's visitor
    if (conv.visitor?.sessionId !== sessionId) {
      return new Response("Forbidden", { status: 403 });
    }
  } else {
    return new Response("Unauthorized", { status: 401 });
  }

  const afterId = parseLastEventId(
    req.headers.get("last-event-id"),
    searchParams.get("after"),
  );

  const encoder = new TextEncoder();
  let unsubscribeConversation: (() => void) | null = null;
  let unsubscribeSignals: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let closed = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (unsubscribeConversation) {
      unsubscribeConversation();
      unsubscribeConversation = null;
    }
    if (unsubscribeSignals) {
      unsubscribeSignals();
      unsubscribeSignals = null;
    }
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  };

  req.signal.addEventListener("abort", cleanup, { once: true });

  const stream = new ReadableStream({
    start(controller) {
      const write = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };
      const send = (event: string, data: unknown, eventId?: number) =>
        write(encodeSseEvent({ id: eventId, event, data }));

      // Initial hello so the client knows the stream is live and can catch up
      // on anything sent between the last render and this connection.
      send("ready", { conversationId: id });

      // Buffered subscription replays missed events synchronously before
      // attaching the live listener, so nothing slips through the reconnect gap.
      // Widget visitors never receive internal staff notes, even transiently.
      const isWidgetVisitor = !actorId;
      const sub = subscribeConversation(
        id,
        (evt) => {
          if (isWidgetVisitor && evt.type === "message") {
            const payload = evt.payload as { isInternal?: boolean } | null;
            if (payload?.isInternal) return;
          }
          send(evt.type, evt.payload, evt.id);
        },
        afterId ?? undefined,
      );
      unsubscribeConversation = sub.unsubscribe;

      unsubscribeSignals = subscribe(id, (evt) => send(evt.type, evt.payload));

      // Keep the connection alive through proxies
      heartbeat = setInterval(() => write(SSE_HEARTBEAT), 20_000);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
}
