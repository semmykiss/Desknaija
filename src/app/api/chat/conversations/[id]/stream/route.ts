import { getSession } from "@/lib/auth/session";
import { resolveActor } from "@/lib/authz/actor";
import { hasPermission, hasTenantScope } from "@/lib/authz/policy";
import { subscribe } from "@/lib/chat-events";
import { resolveTenantId, DEFAULT_TENANT_SLUG } from "@/lib/tenants";
import { getConversation } from "@/lib/services/chat";
import { isUuid } from "@/lib/authz/actor";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Server-Sent Events stream for a live conversation.
 *
 * Agent clients authenticate with a NextAuth session (and must hold
 * `chat.view` plus access to the conversation); widget clients pass
 * `sessionId` as a query param plus the tenant header. In both cases we verify
 * the caller has access to the conversation before streaming.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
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
    if (!hasPermission(actor, "chat.view")) return new Response("Forbidden", { status: 403 });
    tenantId = actor.tenantId;
    actorId = actor.userId;
    tenantWide = hasTenantScope(actor, "chat.view");
  } else if (sessionId) {
    tenantId = await resolveTenantId(req.headers.get("x-desknija-tenant") ?? DEFAULT_TENANT_SLUG);
  }
  if (!tenantId) return new Response("Unauthorized", { status: 401 });

  const conv = await getConversation({ tenantId, id });
  if (!conv) return new Response("Not found", { status: 404 });

  if (actorId) {
    const convRow = conv.conversation;
    if (!tenantWide && convRow.assigneeId !== null && convRow.assigneeId !== actorId) {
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

  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream({
    start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          /* client disconnected */
        }
      };

      // Initial hello so the client knows the stream is live
      send("ready", { conversationId: id });

      unsubscribe = subscribe(id, (evt) => send(evt.type, evt.payload));

      // Keep the connection alive through proxies
      heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          /* client disconnected */
        }
      }, 20_000);
    },
    cancel() {
      if (unsubscribe) unsubscribe();
      if (heartbeat) clearInterval(heartbeat);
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
