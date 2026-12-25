import { requirePermission } from "@/lib/authz/actor";
import { hasPermission } from "@/lib/authz/policy";
import { listResources } from "@/lib/services/resources";
import { KbManager } from "@/components/kb-manager";

export const dynamic = "force-dynamic";

export default async function KnowledgePage() {
  const actor = await requirePermission("kb.view");
  const [articles, categoryRows] = await Promise.all([
    listResources("kb-articles", actor),
    listResources("kb-categories", actor),
  ]);

  return (
    <KbManager
      articles={articles.map((a: any) => ({
        id: a.id,
        title: a.title,
        slug: a.slug,
        body: a.body,
        category: a.category,
        categoryId: a.categoryId ?? null,
        published: a.published,
        viewCount: a.viewCount,
        updatedAt: new Date(a.updatedAt).toISOString(),
      }))}
      categories={(categoryRows as any[]).map((c) => ({
        id: c.id,
        name: c.name,
      }))}
      canManage={hasPermission(actor, "kb.manage")}
    />
  );
}
