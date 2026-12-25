import { getSession } from "@/lib/auth/session";
import { resolveActor } from "@/lib/authz/actor";
import {
  subscribeNotifications,
  type NotificationEventPayload,
} from "@/lib/chat-events";
import {
  SSE_HEADERS,
  SSE_HEARTBEAT,
  encodeSseEvent,
  parseLastEventId,
} from "@/lib/chat-stream";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HEARTBEAT_INTERVAL_MS = 20_000;

/**
 * Personal live notification stream for the signed-in dashboard user. The
 * tenant-wide buffer is filtered to notifications addressed to this actor, so
 * a user only receives their own alerts.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session?.user) return new Response("Unauthorized", { status: 401 });
  const actor = await resolveActor(session.user.id).catch(() => null);
  if (!actor) return new Response("Unauthorized", { status: 401 });

  const { searchParams } = new URL(req.url);
  const afterId = parseLastEventId(
    req.headers.get("last-event-id"),
    searchParams.get("after"),
  );

  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let closed = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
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

      send("ready", { userId: actor.userId });

      const sub = subscribeNotifications(
        actor.tenantId,
        (evt) => {
          const payload = evt.payload as NotificationEventPayload | null;
          if (
            !payload ||
            !Array.isArray(payload.userIds) ||
            !payload.userIds.includes(actor.userId)
          ) {
            return;
          }
          send(
            "notification",
            {
              title: payload.title,
              body: payload.body,
              type: payload.type,
              link: payload.link,
            },
            evt.id,
          );
        },
        afterId ?? undefined,
      );
      unsubscribe = sub.unsubscribe;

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
