import { NextResponse } from "next/server";
import { guardPermission } from "@/lib/authz/http";
import { db } from "@/lib/db";
import { kbArticles } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { suggestArticles } from "@/lib/chat-copilot";

/**
 * Agent-facing KB suggestion endpoint. Given the in-progress draft, returns
 * the most relevant published KB articles. Never auto-sends anything.
 */
export async function GET(req: Request) {
  const guard = await guardPermission("chat.reply");
  if (!guard.ok) return guard.response;
  const { searchParams } = new URL(req.url);
  const draft = (searchParams.get("draft") ?? "").slice(0, 2000);
  if (draft.trim().length < 3) return NextResponse.json({ suggestions: [] });

  const articles = await db
    .select({
      id: kbArticles.id,
      title: kbArticles.title,
      slug: kbArticles.slug,
      body: kbArticles.body,
    })
    .from(kbArticles)
    .where(
      and(
        eq(kbArticles.tenantId, guard.actor.tenantId),
        eq(kbArticles.published, true),
      ),
    )
    .limit(200);

  const suggestions = suggestArticles(draft, articles, 3).map((s) => ({
    ...s,
    body: articles.find((a) => a.id === s.id)?.body ?? "",
  }));
  return NextResponse.json({ suggestions });
}
