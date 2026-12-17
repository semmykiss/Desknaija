import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { kbArticles, tenants } from "@/lib/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Eye } from "lucide-react";
import { formatDateTime } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function KbArticlePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [tenant] = await db.select().from(tenants).limit(1);
  if (!tenant) notFound();

  const [article] = await db
    .select()
    .from(kbArticles)
    .where(and(eq(kbArticles.tenantId, tenant.id), eq(kbArticles.slug, slug), eq(kbArticles.published, true)))
    .limit(1);
  if (!article) notFound();

  // Fire-and-forget helpfulness tracking
  await db.update(kbArticles).set({ viewCount: sql`${kbArticles.viewCount} + 1` }).where(eq(kbArticles.id, article.id));

  const paragraphs = article.body.split(/\n{2,}/);

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="border-b bg-white">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-6">
          <Link href="/portal" className="flex items-center gap-2">
            <div className="gradient-brand flex h-8 w-8 items-center justify-center rounded-lg font-bold text-white">D</div>
            <span className="font-bold">{tenant.name} Help Centre</span>
          </Link>
          <Button variant="ghost" size="sm" asChild><Link href="/portal"><ArrowLeft className="h-4 w-4" /> All articles</Link></Button>
        </div>
      </header>

      <article className="mx-auto max-w-3xl px-6 py-10">
        <Card>
          <CardContent className="p-8">
            <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {article.category && <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 font-medium text-indigo-700">{article.category}</span>}
              <span className="flex items-center gap-1"><Eye className="h-3 w-3" /> {article.viewCount + 1} views</span>
              <span>Updated {formatDateTime(article.updatedAt)}</span>
            </div>
            <h1 className="text-3xl font-bold tracking-tight">{article.title}</h1>
            <div className="mt-6 space-y-4 text-[15px] leading-relaxed text-slate-700">
              {paragraphs.map((p, i) => (
                <p key={i} className="whitespace-pre-wrap">{p}</p>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card className="mt-6 bg-indigo-50/50">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-5">
            <div>
              <p className="font-semibold">Still need help?</p>
              <p className="text-sm text-muted-foreground">Our support team usually replies within business hours.</p>
            </div>
            <Button asChild className="gradient-brand"><Link href="/portal">Submit a ticket</Link></Button>
          </CardContent>
        </Card>
      </article>
    </main>
  );
}
