import { getSession } from "@/lib/auth/session";
import { resolveActor } from "@/lib/authz/actor";
import { hasPermission } from "@/lib/authz/policy";
import { chatRestrictToUserId } from "@/lib/authz/chat";
import { getUnreadCount, countOnlineAgents } from "@/lib/services/chat";
import { activeKeysWithPrefix } from "@/lib/chat-presence";
import {
  subscribeInbox,
  subscribeTenant,
  type BufferedChatEvent,
} from "@/lib/chat-events";
import {
  SSE_HEADERS,
  SSE_HEARTBEAT,
  encodeSseEvent,
  parseLastEventId,
  inboxEventVisibleTo,
  activeVisitorSessions,
  visitorPresencePrefix,
} from "@/lib/chat-stream";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const PRESENCE_INTERVAL_MS = 15_000;
const HEARTBEAT_INTERVAL_MS = 20_000;

/**
 * Tenant-wide live inbox stream for signed-in chat staff.
 *
 * Pushes conversation created/updated, new-message previews, typing and
 * agent-availability events. Events have per-channel ids and a short replay
 * window so an EventSource reconnect with `Last-Event-ID` catches up without
 * losing anything; restricted agents (no tenant-scoped `chat.view`) only
 * receive events for unassigned conversations or their own.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session?.user) return new Response("Unauthorized", { status: 401 });
  const actor = await resolveActor(session.user.id).catch(() => null);
  if (!actor) return new Response("Unauthorized", { status: 401 });
  if (!hasPermission(actor, "chat.view"))
    return new Response("Forbidden", { status: 403 });

  const tenantId = actor.tenantId;
  const restrictToUserId = chatRestrictToUserId(actor);
  const { searchParams } = new URL(req.url);
  const afterId = parseLastEventId(
    req.headers.get("last-event-id"),
    searchParams.get("after"),
  );

  const encoder = new TextEncoder();
  let unsubscribeInbox: (() => void) | null = null;
  let unsubscribeTenant: (() => void) | null = null;
  let presenceTimer: ReturnType<typeof setInterval> | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let closed = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (unsubscribeInbox) {
      unsubscribeInbox();
      unsubscribeInbox = null;
    }
    if (unsubscribeTenant) {
      unsubscribeTenant();
      unsubscribeTenant = null;
    }
    if (presenceTimer) {
      clearInterval(presenceTimer);
      presenceTimer = null;
    }
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  };

  req.signal.addEventListener("abort", cleanup, { once: true });

  const activeSessions = () =>
    activeVisitorSessions(
      tenantId,
      activeKeysWithPrefix(visitorPresencePrefix(tenantId)),
    );

  const stream = new ReadableStream({
    async start(controller) {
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

      let ready = {
        unreadCount: 0,
        agentsOnline: 0,
        activeSessions: [] as string[],
        restrictToUserId,
      };
      try {
        const [unreadCount, agentsOnline] = await Promise.all([
          getUnreadCount({ tenantId, userId: restrictToUserId }),
          countOnlineAgents(tenantId),
        ]);
        ready = { ...ready, unreadCount, agentsOnline };
      } catch {
        /* still open the stream with defaults */
      }
      if (closed) return;
      ready.activeSessions = activeSessions();
      send("ready", ready);

      const emit = (evt: BufferedChatEvent) => {
        if (!inboxEventVisibleTo(restrictToUserId, evt.payload)) return;
        send(evt.type, evt.payload, evt.id);
      };

      // Catch-up events (when Last-Event-ID is present) are delivered in order
      // before live events by subscribeInbox.
      const sub = subscribeInbox(tenantId, emit, afterId ?? undefined);
      unsubscribeInbox = sub.unsubscribe;

      unsubscribeTenant = subscribeTenant(tenantId, (evt) => {
        if (evt.type === "agent.updated" || evt.type === "status") {
          send("agent.updated", evt.payload);
        }
      });

      presenceTimer = setInterval(() => {
        send("presence", { sessions: activeSessions() });
      }, PRESENCE_INTERVAL_MS);
      heartbeat = setInterval(
        () => write(SSE_HEARTBEAT),
        HEARTBEAT_INTERVAL_MS,
      );
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
}
