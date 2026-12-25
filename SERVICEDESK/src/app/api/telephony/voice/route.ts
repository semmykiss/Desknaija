import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { ivrMenus, callLog, customers, tickets, messages } from "@/lib/db/schema";
import { eq, and, sql } from "drizzle-orm";
import { verifyTwilioRequest, ivrTwiML, messageTwiML } from "@/lib/telephony/webhook";
import { resolveIvrRoute } from "@/lib/telephony/ivr";
import { resolveNumberForWebhook, recordCall } from "@/lib/services/call-center";
import { writeAudit } from "@/lib/audit";

export const dynamic = "force-dynamic";

/**
 * Twilio inbound voice webhook (public, signature-verified).
 *
 * Flow:
 *  - No Digits  → look up the called number's active IVR menu, play greeting + Gather.
 *  - Digits     → resolve the keypress route (pure IVR engine), record the path,
 *                 create a ticket for `ticket`/`department` routes, or hang up.
 * Idempotent by CallSid; every state change is audited.
 */
export async function POST(req: Request) {
  const tenantId = await verifyTwilioRequest(req);
  if (!tenantId) return NextResponse.json({ error: "Invalid signature" }, { status: 403 });

  const raw = await req.text();
  const form = new URLSearchParams(raw);
  const callSid = form.get("CallSid") ?? "";
  const from = form.get("From") ?? null;
  const to = form.get("To") ?? null;
  const digits = form.get("Digits") ?? "";
  if (!callSid) return NextResponse.json({ error: "Missing CallSid" }, { status: 400 });

  const number = await resolveNumberForWebhook(tenantId, to);
  const menuId = number?.ivrMenuId ?? null;

  // Upsert the call (idempotent on CallSid).
  const { row: call, created } = await recordCall({
    tenantId, callSid, direction: "inbound", fromNumber: from, toNumber: to,
    status: "in-progress", phoneNumberId: number?.id ?? null, ivrMenuId: menuId,
    metadata: { digits },
  });

  if (!digits) {
    // Play the greeting and gather a digit.
    if (!menuId) {
      return new NextResponse(messageTwiML("Welcome. Our agents will be with you shortly."), {
        status: 200, headers: { "content-type": "application/xml" },
      });
    }
    const [menu] = await db.select().from(ivrMenus)
      .where(and(eq(ivrMenus.id, menuId), eq(ivrMenus.tenantId, tenantId), eq(ivrMenus.status, "active"))).limit(1);
    if (!menu) {
      return new NextResponse(messageTwiML("Our menu is temporarily unavailable. Goodbye."), {
        status: 200, headers: { "content-type": "application/xml" },
      });
    }
    const action = new URL(`/api/telephony/voice?tenant=${encodeURIComponent(new URL(req.url).searchParams.get("tenant") ?? "desknaija-demo")}`, req.url).toString();
    return new NextResponse(ivrTwiML(menu.greeting, action), {
      status: 200, headers: { "content-type": "application/xml" },
    });
  }

  // Caller pressed a digit — resolve the route.
  if (!menuId) {
    return new NextResponse(messageTwiML("Goodbye."), { status: 200, headers: { "content-type": "application/xml" } });
  }
  const [menu] = await db.select().from(ivrMenus)
    .where(and(eq(ivrMenus.id, menuId), eq(ivrMenus.tenantId, tenantId))).limit(1);
  if (!menu) {
    return new NextResponse(messageTwiML("Goodbye."), { status: 200, headers: { "content-type": "application/xml" } });
  }

  const decision = resolveIvrRoute(menu, digits);
  const newPath = [...(call.ivrPath ?? []), decision.matchedKey ?? "fallback"];

  await db.update(callLog).set({ ivrPath: newPath, metadata: { ...(call.metadata ?? {}), lastDigits: digits }, updatedAt: new Date() })
    .where(eq(callLog.id, call.id));

  if (decision.route.type === "hangup") {
    await writeAudit({ tenantId, action: "call.ivr.hangup", entityType: "call_log", entityId: call.id, details: { callSid, digits } });
    return new NextResponse(messageTwiML("Goodbye."), { status: 200, headers: { "content-type": "application/xml" } });
  }

  // ticket / department routes → unified ticket creation.
  if (decision.route.type === "ticket" || decision.route.type === "department") {
    // Find or create customer by phone.
    let customerId = call.customerId ?? null;
    if (!customerId && from) {
      const [existing] = await db.select().from(customers)
        .where(and(eq(customers.tenantId, tenantId), eq(customers.phone, from))).limit(1);
      if (existing) customerId = existing.id;
      else {
        const [c] = await db.insert(customers).values({
          tenantId, name: `Caller ${from}`, phone: from, metadata: { source: "call", callSid },
        }).returning();
        customerId = c.id;
      }
    }
    const [{ nextNumber = 1 } = {}] = await db
      .select({ nextNumber: sql<number>`coalesce(max(${tickets.number}), 0) + 1` })
      .from(tickets).where(eq(tickets.tenantId, tenantId));
    const [ticket] = await db.insert(tickets).values({
      tenantId, number: nextNumber,
      subject: `IVR call from ${from ?? "unknown"}`, status: "open", priority: "medium",
      type: "question", channel: "call", customerId, tags: ["ivr-call"],
      metadata: { source: "call", callSid, ivrPath: newPath, route: decision.route },
    }).returning();
    await db.insert(messages).values({
      tenantId, ticketId: ticket.id, authorType: "system", authorName: "IVR",
      body: `Call routed via IVR (${decision.route.type}). Selected option ${decision.matchedKey}.`, isInternal: true,
    });
    await db.update(callLog).set({ ticketId: ticket.id, customerId, updatedAt: new Date() }).where(eq(callLog.id, call.id));
    await writeAudit({ tenantId, action: "call.ticket.created", entityType: "ticket", entityId: ticket.id, details: { callSid, route: decision.route.type } });
    return new NextResponse(messageTwiML(decision.route.label ?? "Your request has been logged. An agent will contact you."), {
      status: 200, headers: { "content-type": "application/xml" },
    });
  }

  // menu route → jump to another menu's greeting (same gather pattern).
  if (decision.route.type === "menu" && decision.route.target) {
    const [nextMenu] = await db.select().from(ivrMenus)
      .where(and(eq(ivrMenus.id, decision.route.target), eq(ivrMenus.tenantId, tenantId))).limit(1);
    if (nextMenu) {
      const action = new URL(`/api/telephony/voice?tenant=${encodeURIComponent(new URL(req.url).searchParams.get("tenant") ?? "desknaija-demo")}`, req.url).toString();
      return new NextResponse(ivrTwiML(nextMenu.greeting, action), {
        status: 200, headers: { "content-type": "application/xml" },
      });
    }
  }

  void created; // kept for audit/debug clarity
  return new NextResponse(messageTwiML("Goodbye."), { status: 200, headers: { "content-type": "application/xml" } });
}
