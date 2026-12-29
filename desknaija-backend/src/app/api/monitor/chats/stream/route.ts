import { getSession } from "@/lib/auth/session";
import { resolveActor } from "@/lib/authz/actor";
import { canUseSupervisorMonitor } from "@/lib/authz/policy";
import { monitorChatScope } from "@/lib/authz/monitor";
import { subscribeInbox, type BufferedChatEvent } from "@/lib/chat-events";
import {
  SSE_HEADERS,
  SSE_HEARTBEAT,
  encodeSseEvent,
  parseLastEventId,
} from "@/lib/chat-stream";
import { monitorInboxEventRelevant } from "@/lib/monitor-stream";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Silent Supervisor Monitor inbox stream.
 *
 * Deliberately minimal: no presence timer, no agent-availability events, no
 * typing indicators, no unread counters and no writes of any kind. It only
 * forwards scoped, sanitized "monitor.refresh" nudges when a monitored
 * conversation is created, updated or receives a message, so the read-only UI
 * can re-fetch via GET. Agents and visitors receive no signal from it.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session?.user) return new Response("Unauthorized", { status: 401 });
  const actor = await resolveActor(session.user.id).catch(() => null);
  if (!actor) return new Response("Unauthorized", { status: 401 });
  if (!canUseSupervisorMonitor(actor))
    return new Response("Forbidden", { status: 403 });

  const tenantId = actor.tenantId;
  const scope = await monitorChatScope(actor);
  const { searchParams } = new URL(req.url);
  const afterId = parseLastEventId(
    req.headers.get("last-event-id"),
    searchParams.get("after"),
  );

  const encoder = new TextEncoder();
  let unsubscribeInbox: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let closed = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (unsubscribeInbox) {
      unsubscribeInbox();
      unsubscribeInbox = null;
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
      const send = (event: string, data: unknown, id?: number) =>
        write(encodeSseEvent({ id, event, data }));

      send("ready", {
        scope: scope.all ? "tenant" : "scoped",
        assigneeCount: scope.assigneeIds.length,
      });

      const emit = (evt: BufferedChatEvent) => {
        if (!monitorInboxEventRelevant(scope, evt.type, evt.payload)) return;
        send("monitor.refresh", { type: evt.type }, evt.id);
      };
      const sub = subscribeInbox(tenantId, emit, afterId ?? undefined);
      unsubscribeInbox = sub.unsubscribe;

      heartbeat = setInterval(() => write(SSE_HEARTBEAT), 20_000);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
}
