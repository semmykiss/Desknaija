import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { chatVisitors, chatConversations } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { resolveTenantId, DEFAULT_TENANT_SLUG } from "@/lib/tenants";
import {
  broadcastCallSignal,
  getCallSignals,
} from "@/lib/services/chat-call-signals";
import {
  routeIncomingCall,
  clearRoutedCall,
} from "@/lib/services/chat-call-routing";
import { createMessage } from "@/lib/services/chat";
import {
  registerCall,
  markCallAccepted,
  isCallAccepted,
  logMissedCall,
} from "@/lib/services/chat-call-log";

const candidateSchema = z.record(z.string(), z.unknown());

const signalBody = z.object({
  sessionId: z.string().min(1),
  action: z.enum([
    "invite",
    "accept",
    "decline",
    "offer",
    "answer",
    "ice",
    "end",
    "transfer",
  ]),
  callId: z.string().min(1).max(100),
  sdp: z.string().max(100_000).optional(),
  candidate: candidateSchema.nullable().optional(),
  candidates: z.array(candidateSchema).max(64).optional(),
  iceRestart: z.boolean().optional(),
  reason: z.string().max(100).optional(),
  durationSec: z.number().int().min(0).max(86_400).optional(),
  targetAgent: z.string().optional(),
});

function formatDuration(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

// Public (widget) endpoint: relay WebRTC voice-call signaling for a visitor's conversation.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const tenantId = await resolveTenantId(
    req.headers.get("x-desknija-tenant") ?? DEFAULT_TENANT_SLUG,
  );
  if (!tenantId)
    return NextResponse.json({ error: "Unknown tenant" }, { status: 400 });
  const { id } = await params;

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }
  const parsed = signalBody.safeParse(json);
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const [visitor] = await db
    .select()
    .from(chatVisitors)
    .where(
      and(
        eq(chatVisitors.tenantId, tenantId),
        eq(chatVisitors.sessionId, parsed.data.sessionId),
      ),
    )
    .limit(1);
  if (!visitor)
    return NextResponse.json({ error: "Visitor not found" }, { status: 404 });

  const [conv] = await db
    .select()
    .from(chatConversations)
    .where(
      and(
        eq(chatConversations.id, id),
        eq(chatConversations.visitorId, visitor.id),
      ),
    )
    .limit(1);
  if (!conv)
    return NextResponse.json(
      { error: "Conversation not found" },
      { status: 404 },
    );

  const { sessionId: _sessionId, ...payload } = parsed.data;
  const visitorName = visitor.name ?? "Visitor";

  if (payload.action === "transfer") {
    // Handle call transfer to target agent
    const targetAgentId = payload.targetAgent;
    if (!targetAgentId) {
      return NextResponse.json(
        { error: "Target agent ID is required for call transfer" },
        { status: 400 },
      );
    }
    // Log the transfer event
    await createMessage({
      tenantId,
      conversationId: id,
      authorType: "system",
      authorId: visitor.id,
      authorName: visitorName,
      body: `Call transferred to agent ${targetAgentId}`,
      isInternal: true,
    });
    // Broadcast the transfer signal to all connected agents
    broadcastCallSignal({
      tenantId,
      conversationId: id,
      callId: payload.callId,
      payload: {
        ...payload,
        targetAgent: targetAgentId,
        from: "system" as const,
      },
      tenant: true,
    });
    return NextResponse.json({ ok: true });
  }

  if (payload.action === "invite") {
    registerCall({
      tenantId,
      conversationId: id,
      callId: payload.callId,
      direction: "visitor",
      visitorId: visitor.id,
      visitorName,
    });
    // Round-robin: ring the next available agent (or notify the visitor that
    // nobody is available). The routing service publishes the targeted invite.
    await routeIncomingCall({
      tenantId,
      conversationId: id,
      callId: payload.callId,
      visitorName,
    });
  } else {
    const wasAccepted = isCallAccepted(tenantId, payload.callId);
    if (payload.action === "accept") {
      markCallAccepted(tenantId, payload.callId);
    }
    if (payload.action === "end" || payload.action === "decline") {
      if (!wasAccepted) {
        await logMissedCall({
          tenantId,
          conversationId: id,
          callId: payload.callId,
          direction: "visitor",
          visitorId: visitor.id,
          visitorName,
          reason:
            payload.action === "decline"
              ? "declined"
              : payload.reason === "timeout"
                ? "timeout"
                : "cancelled",
        });
      }
      clearRoutedCall(tenantId, payload.callId);
    }
    const tenantEvent = {
      ...payload,
      conversationId: id,
      visitorName,
      from: "visitor" as const,
    };
    broadcastCallSignal({
      tenantId,
      conversationId: id,
      callId: payload.callId,
      payload: tenantEvent,
      tenant:
        payload.action === "accept" ||
        payload.action === "decline" ||
        payload.action === "end",
    });
  }

  // Record a compact call log entry visible to agents when a call ends.
  if (payload.action === "end" && (payload.durationSec ?? 0) > 0) {
    await createMessage({
      tenantId,
      conversationId: id,
      authorType: "system",
      authorId: visitor.id,
      authorName: visitor.name ?? "Visitor",
      body: `Voice call ended · ${formatDuration(payload.durationSec ?? 0)}`,
      isInternal: true,
    });
  }

  return NextResponse.json({ ok: true });
}

/** Catch-up endpoint for widget callers: replay missed signals after=<seq>. */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const tenantId = await resolveTenantId(
    req.headers.get("x-desknija-tenant") ?? DEFAULT_TENANT_SLUG,
  );
  if (!tenantId)
    return NextResponse.json({ error: "Unknown tenant" }, { status: 400 });
  const { id } = await params;
  const sp = new URL(req.url).searchParams;
  const sessionId = sp.get("sessionId");
  const callId = sp.get("callId");
  if (!sessionId || !callId)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const [visitor] = await db
    .select()
    .from(chatVisitors)
    .where(
      and(
        eq(chatVisitors.tenantId, tenantId),
        eq(chatVisitors.sessionId, sessionId),
      ),
    )
    .limit(1);
  if (!visitor)
    return NextResponse.json({ error: "Visitor not found" }, { status: 404 });
  const [conv] = await db
    .select({ id: chatConversations.id })
    .from(chatConversations)
    .where(
      and(
        eq(chatConversations.id, id),
        eq(chatConversations.visitorId, visitor.id),
      ),
    )
    .limit(1);
  if (!conv)
    return NextResponse.json(
      { error: "Conversation not found" },
      { status: 404 },
    );

  const after = Number(sp.get("after") ?? "0");
  return NextResponse.json(
    getCallSignals(callId, Number.isFinite(after) && after > 0 ? after : 0),
  );
}
