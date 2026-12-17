import { requirePermission } from "@/lib/authz/actor";
import { listResources } from "@/lib/services/resources";
import { KbManager } from "@/components/kb-manager";

export const dynamic = "force-dynamic";

export default async function KnowledgePage() {
  const actor = await requirePermission("kb.view");
  const articles = await listResources("kb-articles", actor);

  return (
    <KbManager
      articles={articles.map((a: any) => ({
        id: a.id, title: a.title, slug: a.slug, body: a.body, category: a.category,
        published: a.published, viewCount: a.viewCount, updatedAt: new Date(a.updatedAt).toISOString(),
      }))}
    />
  );
}
