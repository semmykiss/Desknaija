import { getSession } from "@/lib/auth/session";
import { isUuid, resolveActor } from "@/lib/authz/actor";
import { canUseSupervisorMonitor } from "@/lib/authz/policy";
import { monitorChatScope } from "@/lib/authz/monitor";
import { getConversation } from "@/lib/services/chat";
import { subscribeConversation, type BufferedChatEvent } from "@/lib/chat-events";
import {
  SSE_HEADERS,
  SSE_HEARTBEAT,
  encodeSseEvent,
  parseLastEventId,
} from "@/lib/chat-stream";
import {
  monitorChatScopeAllowsConversation,
  monitorConversationEventAllowed,
} from "@/lib/monitor-stream";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Silent Supervisor Monitor conversation stream. Read-only: exposes message
 * and conversation-status updates only. Typing indicators and call signals are
 * never forwarded, and the monitor never publishes to any chat channel.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id)) return new Response("Not found", { status: 404 });

  const session = await getSession();
  if (!session?.user) return new Response("Unauthorized", { status: 401 });
  const actor = await resolveActor(session.user.id).catch(() => null);
  if (!actor) return new Response("Unauthorized", { status: 401 });
  if (!canUseSupervisorMonitor(actor))
    return new Response("Forbidden", { status: 403 });

  const conv = await getConversation({ tenantId: actor.tenantId, id });
  if (!conv) return new Response("Not found", { status: 404 });
  const scope = await monitorChatScope(actor);
  if (!monitorChatScopeAllowsConversation(scope, conv.conversation))
    return new Response("Not found", { status: 404 });

  const { searchParams } = new URL(req.url);
  const afterId = parseLastEventId(
    req.headers.get("last-event-id"),
    searchParams.get("after"),
  );

  const encoder = new TextEncoder();
  let unsubscribeConversation: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let closed = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (unsubscribeConversation) {
      unsubscribeConversation();
      unsubscribeConversation = null;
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

      send("ready", { conversationId: id });

      const emit = (evt: BufferedChatEvent) => {
        if (!monitorConversationEventAllowed(evt.type)) return;
        send(evt.type, evt.payload, evt.id);
      };
      const sub = subscribeConversation(id, emit, afterId ?? undefined);
      unsubscribeConversation = sub.unsubscribe;

      heartbeat = setInterval(() => write(SSE_HEARTBEAT), 20_000);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
}
