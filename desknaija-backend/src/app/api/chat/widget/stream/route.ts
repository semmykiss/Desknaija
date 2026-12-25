import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { chatVisitors } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { markActive } from "@/lib/chat-presence";
import {
  subscribeTenant,
  subscribeVisitor,
  type BufferedChatEvent,
} from "@/lib/chat-events";
import {
  SSE_HEADERS,
  SSE_HEARTBEAT,
  encodeSseEvent,
  parseLastEventId,
  visitorPresenceKey,
} from "@/lib/chat-stream";
import { countOnlineAgents } from "@/lib/services/chat";
import { isTenantBlocked } from "@/lib/services/licenses";
import { resolveTenantId, DEFAULT_TENANT_SLUG } from "@/lib/tenants";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HEARTBEAT_INTERVAL_MS = 20_000;
const PRESENCE_REFRESH_MS = 10_000;

/**
 * Public visitor stream for the chat widget.
 *
 * Pushes proactive engagement prompts and live agent availability (`status`)
 * without polling. Widgets are identified by their tenant + visitor session id
 * (the same credential the widget message endpoints use). Events are buffered
 * briefly so reconnect with `Last-Event-ID` catches up on missed prompts.
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const sessionId = (searchParams.get("sessionId") ?? "").trim();
  if (!sessionId)
    return NextResponse.json({ error: "sessionId required" }, { status: 400 });

  const tenantRef =
    req.headers.get("x-desknija-tenant") ??
    searchParams.get("tenant") ??
    DEFAULT_TENANT_SLUG;
  const tenantId = await resolveTenantId(tenantRef);
  if (!tenantId)
    return NextResponse.json({ error: "Unknown tenant" }, { status: 400 });

  const [visitor] = await db
    .select({ id: chatVisitors.id })
    .from(chatVisitors)
    .where(
      and(
        eq(chatVisitors.tenantId, tenantId),
        eq(chatVisitors.sessionId, sessionId),
      ),
    )
    .limit(1);
  if (!visitor) return new Response("Forbidden", { status: 403 });

  const afterId = parseLastEventId(
    req.headers.get("last-event-id"),
    searchParams.get("after"),
  );

  const encoder = new TextEncoder();
  let unsubscribeVisitor: (() => void) | null = null;
  let unsubscribeStatus: (() => void) | null = null;
  let presenceTimer: ReturnType<typeof setInterval> | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let closed = false;
  let unavailable = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (unsubscribeVisitor) {
      unsubscribeVisitor();
      unsubscribeVisitor = null;
    }
    if (unsubscribeStatus) {
      unsubscribeStatus();
      unsubscribeStatus = null;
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

      const statusPayload = (agentsOnline: number) => {
        if (unavailable)
          return { agentsOnline: 0, online: false, unavailable: true };
        return { agentsOnline, online: agentsOnline > 0 };
      };

      let agentsOnline = 0;
      try {
        unavailable = await isTenantBlocked(tenantId);
        if (!unavailable) agentsOnline = await countOnlineAgents(tenantId);
      } catch {
        /* still open the stream */
      }
      if (closed) return;
      send("ready", statusPayload(agentsOnline));

      const emit = (evt: BufferedChatEvent) =>
        send(evt.type, evt.payload, evt.id);
      const sub = subscribeVisitor(
        tenantId,
        sessionId,
        emit,
        afterId ?? undefined,
      );
      unsubscribeVisitor = sub.unsubscribe;

      unsubscribeStatus = subscribeTenant(tenantId, (evt) => {
        if (evt.type !== "status") return;
        const payload = evt.payload as { agentsOnline?: number };
        const online =
          typeof payload?.agentsOnline === "number" ? payload.agentsOnline : 0;
        send("status", statusPayload(online));
      });

      markActive(visitorPresenceKey(tenantId, sessionId));
      presenceTimer = setInterval(() => {
        markActive(visitorPresenceKey(tenantId, sessionId));
      }, PRESENCE_REFRESH_MS);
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
