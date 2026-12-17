import { NextResponse } from "next/server";
import {
  getOrCreateVisitor,
  createConversation,
} from "@/lib/services/chat";
import { resolveTenantId, DEFAULT_TENANT_SLUG } from "@/lib/tenants";
import { z } from "zod";

const body = z.object({
  sessionId: z.string().min(1),
  name: z.string().max(200).optional(),
  email: z.string().email().max(320).optional(),
  subject: z.string().max(300).optional(),
  initialMessage: z.string().min(1).max(5000),
  offline: z.boolean().optional(),
});

export async function POST(req: Request) {
  const tenantId = await resolveTenantId(req.headers.get("x-desknija-tenant") ?? DEFAULT_TENANT_SLUG);
  if (!tenantId) return NextResponse.json({ error: "Unknown tenant" }, { status: 400 });

  const parsed = body.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  // Ensure visitor exists
  const visitor = await getOrCreateVisitor({
    tenantId,
    sessionId: parsed.data.sessionId,
    name: parsed.data.name ?? null,
    email: parsed.data.email ?? null,
  });

  // Create conversation (flagged offline when the visitor left a message outside hours)
  const conversation = await createConversation({
    tenantId,
    visitorId: visitor.id,
    subject: parsed.data.subject,
    offline: parsed.data.offline ?? false,
  });

  // Create the initial message from the customer
  await import("@/lib/services/chat").then(({ createMessage }) =>
    createMessage({
      tenantId,
      conversationId: conversation.id,
      authorType: "customer",
      authorId: visitor.id,
      authorName: parsed.data.name ?? visitor.name ?? "Visitor",
      body: parsed.data.initialMessage,
    })
  );

  return NextResponse.json({ visitor, conversation }, { status: 201 });
}
