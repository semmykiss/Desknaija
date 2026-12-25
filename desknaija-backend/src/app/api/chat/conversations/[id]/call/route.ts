import { NextResponse } from "next/server";
import { z } from "zod";
import { guardPermission, forbidden } from "@/lib/authz/http";
import { canAccessConversation } from "@/lib/authz/chat";
import { loadConversationForActor } from "@/lib/authz/chat-server";
import { isUuid } from "@/lib/authz/actor";
import {
  broadcastCallSignal,
  getCallSignals,
} from "@/lib/services/chat-call-signals";
import {
  acceptRoutedCall,
  declineRoutedCall,
  clearRoutedCall,
} from "@/lib/services/chat-call-routing";
import {
  registerCall,
  markCallAccepted,
  isCallAccepted,
  logMissedCall,
} from "@/lib/services/chat-call-log";
import { createMessage } from "@/lib/services/chat";

const candidateSchema = z.record(z.string(), z.unknown());

const signalBody = z.object({
  action: z.enum([
    "invite",
    "accept",
    "decline",
    "offer",
    "answer",
    "ice",
    "end",
  ]),
  callId: z.string().min(1).max(100),
  sdp: z.string().max(100_000).optional(),
  candidate: candidateSchema.nullable().optional(),
  candidates: z.array(candidateSchema).max(64).optional(),
  iceRestart: z.boolean().optional(),
  reason: z.string().max(100).optional(),
  durationSec: z.number().int().min(0).max(86_400).optional(),
});

function formatDuration(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

// Agent endpoint: relay WebRTC voice-call signaling to the conversation's SSE bus.
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("chat.reply");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isUuid(id))
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  const conv = await loadConversationForActor(guard.actor, id);
  if (!conv) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!canAccessConversation(guard.actor, conv.conversation))
    return forbidden();

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }
  const parsed = signalBody.safeParse(json);
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const payload = parsed.data;
  const tenantId = guard.actor.tenantId;

  if (payload.action === "invite") {
    registerCall({
      tenantId,
      conversationId: id,
      callId: payload.callId,
      direction: "agent",
      visitorName: "Visitor",
    });
  }

  if (payload.action === "accept") {
    const result = acceptRoutedCall(
      tenantId,
      payload.callId,
      guard.actor.userId,
    );
    if (result === "rejected") {
      return NextResponse.json(
        { error: "Call is no longer ringing for you" },
        { status: 409 },
      );
    }
    markCallAccepted(tenantId, payload.callId);
  } else if (payload.action === "decline") {
    const result = await declineRoutedCall(
      tenantId,
      payload.callId,
      guard.actor.userId,
    );
    if (result === "handled") {
      // The routing service dismissed this agent's ringer and either rang the
      // next agent in the rotation or notified the visitor.
      return NextResponse.json({ ok: true, routed: true });
    }
    if (result === "rejected") {
      return NextResponse.json(
        { error: "Call is no longer ringing for you" },
        { status: 409 },
      );
    }
  } else if (payload.action === "end") {
    if (!isCallAccepted(tenantId, payload.callId)) {
      await logMissedCall({
        tenantId,
        conversationId: id,
        callId: payload.callId,
        direction: "agent",
        reason: payload.reason === "timeout" ? "timeout" : "cancelled",
      });
    }
    clearRoutedCall(tenantId, payload.callId);
  }

  const agentEvent = { ...payload, conversationId: id, from: "agent" as const };
  // Let every open agent dashboard dismiss its incoming-call ringer when an
  // agent accepts, declines or ends the call. Every signal is buffered so a
  // browser that is still joining the conversation stream can catch up.
  broadcastCallSignal({
    tenantId,
    conversationId: id,
    callId: payload.callId,
    payload: agentEvent,
    tenant:
      payload.action === "accept" ||
      payload.action === "decline" ||
      payload.action === "end",
  });

  // Record a compact call log entry in the transcript when a call ends.
  if (payload.action === "end" && (payload.durationSec ?? 0) > 0) {
    await createMessage({
      tenantId: guard.actor.tenantId,
      conversationId: id,
      authorType: "system",
      authorId: guard.actor.userId,
      authorName: guard.actor.name,
      body: `Voice call ended · ${formatDuration(payload.durationSec ?? 0)}`,
      isInternal: true,
    });
  }

  return NextResponse.json({ ok: true });
}

/** Catch-up endpoint: replay call signals this client missed (after=<seq>). */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("chat.reply");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  if (!isUuid(id))
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  const conv = await loadConversationForActor(guard.actor, id);
  if (!conv) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!canAccessConversation(guard.actor, conv.conversation))
    return forbidden();

  const sp = new URL(req.url).searchParams;
  const callId = sp.get("callId");
  if (!callId)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const after = Number(sp.get("after") ?? "0");
  const result = getCallSignals(
    callId,
    Number.isFinite(after) && after > 0 ? after : 0,
  );
  return NextResponse.json(result);
}
