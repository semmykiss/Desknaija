import { NextResponse } from "next/server";
import { resolvePortalTenantForRequest } from "@/lib/portal";
import { answerFromKnowledgeBase } from "@/lib/services/answer-bot";

/** Public widget answer-bot endpoint: searches published KB articles. */
export async function POST(req: Request) {
  const raw = (await req.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }
  const message = typeof raw.message === "string" ? raw.message.trim() : "";
  if (!message)
    return NextResponse.json({ error: "Message is required" }, { status: 400 });
  if (message.length > 2000)
    return NextResponse.json({ error: "Message is too long" }, { status: 400 });
  const tenant = await resolvePortalTenantForRequest(req);
  if (!tenant)
    return NextResponse.json({ error: "Unknown tenant" }, { status: 400 });
  try {
    const result = await answerFromKnowledgeBase(tenant.id, message);
    return NextResponse.json(result);
  } catch (e) {
    console.error("Widget search failed", e);
    return NextResponse.json(
      { error: "Could not search help articles" },
      { status: 500 },
    );
  }
}
