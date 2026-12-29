import { getSession } from "@/lib/auth/session";
import { resolveActor } from "@/lib/authz/actor";
import { hasPermission } from "@/lib/authz/policy";
import { subscribeChannel, tenantCallChannelKey } from "@/lib/chat-events";
import { markCallAgentConnected } from "@/lib/services/chat-call-routing";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Tenant-wide SSE stream for live-chat call ringing.
 *
 * Every signed-in agent dashboard keeps this stream open so an incoming visitor
 * call rings even when the agent is not viewing that specific conversation.
 * Only call-lifecycle events are relayed; SDP/ICE stay on the per-conversation
 * stream.
 */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session?.user) return new Response("Unauthorized", { status: 401 });
  const actor = await resolveActor(session.user.id);
  if (!actor) return new Response("Unauthorized", { status: 401 });
  if (!hasPermission(actor, "chat.view"))
    return new Response("Forbidden", { status: 403 });

  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let releasePresence: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const cleanup = () => {
    if (releasePresence) {
      releasePresence();
      releasePresence = null;
    }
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
      const send = (event: string, data: unknown, id?: number) => {
        try {
          controller.enqueue(
            encoder.encode(
              `${id !== undefined ? `id: ${id}\n` : ""}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
            ),
          );
        } catch {
          /* client disconnected */
          cleanup();
        }
      };

      // Presence: this agent can receive incoming call rings while connected.
      releasePresence = markCallAgentConnected(actor.tenantId, actor.userId);

      send("ready", { tenantId: actor.tenantId });

      // Catch-up cursor: browsers resend `Last-Event-ID` on auto-reconnect;
      // manual reconnects pass ?after=<id>. Events published while this agent
      // was briefly disconnected (including call invites) are replayed.
      const headerId = req.headers.get("last-event-id");
      const queryAfter = new URL(req.url).searchParams.get("after");
      const rawAfter =
        headerId !== null && headerId !== "" ? headerId : queryAfter;
      const afterId =
        rawAfter !== null && Number.isFinite(Number(rawAfter))
          ? Number(rawAfter)
          : null;

      const sub = subscribeChannel(
        tenantCallChannelKey(actor.tenantId),
        (evt) => {
          if (evt.type !== "call") return;
          send("call", evt.payload, evt.id);
        },
        afterId,
      );
      unsubscribe = sub.unsubscribe;

      // Short keep-alive also detects closed dashboards quickly so they stop
      // being treated as available for incoming calls.
      heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          cleanup();
        }
      }, 3_000);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
