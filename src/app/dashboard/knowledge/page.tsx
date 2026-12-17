import { requireAgent } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { kbArticles } from "@/lib/db/schema";
import { eq, desc } from "drizzle-orm";
import { KbManager } from "@/components/kb-manager";

export const dynamic = "force-dynamic";

export default async function KnowledgePage() {
  const user = await requireAgent();
  const articles = await db.select().from(kbArticles).where(eq(kbArticles.tenantId, user.tenantId)).orderBy(desc(kbArticles.updatedAt));

  return (
    <KbManager
      articles={articles.map((a) => ({
        id: a.id, title: a.title, slug: a.slug, body: a.body, category: a.category,
        published: a.published, viewCount: a.viewCount, updatedAt: new Date(a.updatedAt).toISOString(),
      }))}
    />
  );
}
