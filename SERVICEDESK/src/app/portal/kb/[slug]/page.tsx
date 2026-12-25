import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Clock,
  Eye,
  LifeBuoy,
  Mail,
  MessageSquareText,
} from "lucide-react";
import { db } from "@/lib/db";
import { kbArticles, kbCategories } from "@/lib/db/schema";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PortalShell } from "@/components/portal-shell";
import { getPortalContext, resolvePortalPageTenant } from "@/lib/portal";
import { portalHref } from "@/lib/portal-shared";
import { formatDateTime, formatRelative } from "@/lib/utils";

export const dynamic = "force-dynamic";

function readMinutes(body: string): number {
  const words = body.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 200));
}

export default async function KbArticlePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ tenant?: string }>;
}) {
  const { slug } = await params;
  const { tenant: tenantRef } = await searchParams;
  const tenant = await resolvePortalPageTenant(tenantRef);
  if (!tenant) notFound();
  const { branding, terminology } = getPortalContext(tenant);
  const tenantSlug = tenant.slug;

  const [article] = await db
    .select({
      article: kbArticles,
      categoryName: kbCategories.name,
      categorySlug: kbCategories.slug,
    })
    .from(kbArticles)
    .leftJoin(kbCategories, eq(kbArticles.categoryId, kbCategories.id))
    .where(
      and(
        eq(kbArticles.tenantId, tenant.id),
        eq(kbArticles.slug, slug),
        eq(kbArticles.published, true),
      ),
    )
    .limit(1);
  if (!article) notFound();

  const [viewRow] = await db
    .update(kbArticles)
    .set({ viewCount: sql`${kbArticles.viewCount} + 1` })
    .where(
      and(
        eq(kbArticles.id, article.article.id),
        eq(kbArticles.tenantId, tenant.id),
      ),
    )
    .returning({ viewCount: kbArticles.viewCount });

  const relatedFilter = article.article.categoryId
    ? eq(kbArticles.categoryId, article.article.categoryId)
    : article.article.category
      ? eq(kbArticles.category, article.article.category)
      : undefined;

  const related = await db
    .select({
      id: kbArticles.id,
      title: kbArticles.title,
      slug: kbArticles.slug,
      viewCount: kbArticles.viewCount,
    })
    .from(kbArticles)
    .where(
      and(
        eq(kbArticles.tenantId, tenant.id),
        eq(kbArticles.published, true),
        ne(kbArticles.id, article.article.id),
        relatedFilter,
      ),
    )
    .orderBy(desc(kbArticles.viewCount), desc(kbArticles.updatedAt))
    .limit(3);

  const categoryName = article.categoryName ?? article.article.category;
  const paragraphs = article.article.body
    .split(/\n{2,}/)
    .filter((p) => p.trim());
  const views = viewRow?.viewCount ?? article.article.viewCount + 1;

  return (
    <PortalShell
      tenantSlug={tenantSlug}
      branding={branding}
      active="kb"
      terminology={terminology}
    >
      <nav
        aria-label="Breadcrumb"
        className="mb-4 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground"
      >
        <Link
          href={portalHref("/portal", tenantSlug)}
          className="hover:text-foreground"
        >
          Help centre
        </Link>
        <span aria-hidden>/</span>
        <Link
          href={portalHref("/portal/kb", tenantSlug)}
          className="hover:text-foreground"
        >
          {terminology.kbLabel}
        </Link>
        {categoryName && (
          <>
            <span aria-hidden>/</span>
            <Link
              href={portalHref(
                `/portal/kb?category=${encodeURIComponent(article.categorySlug ?? categoryName)}`,
                tenantSlug,
              )}
              className="hover:text-foreground"
            >
              {categoryName}
            </Link>
          </>
        )}
        <span aria-hidden>/</span>
        <span className="truncate text-foreground/80">
          {article.article.title}
        </span>
      </nav>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_270px]">
        <div>
          <article className="overflow-hidden rounded-2xl border border-border/70 bg-card">
            <div className="p-6 sm:p-9">
              <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {categoryName && (
                  <Link
                    href={portalHref(
                      `/portal/kb?category=${encodeURIComponent(article.categorySlug ?? categoryName)}`,
                      tenantSlug,
                    )}
                    className="rounded-full bg-primary/10 px-2.5 py-1 font-semibold text-primary ring-1 ring-inset ring-primary/15 transition-colors hover:bg-primary/15"
                  >
                    {categoryName}
                  </Link>
                )}
                <span className="inline-flex items-center gap-1">
                  <Eye className="h-3 w-3" /> {views} view
                  {views === 1 ? "" : "s"}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3" />{" "}
                  {readMinutes(article.article.body)} min read
                </span>
              </div>

              <h1 className="text-2xl font-bold leading-tight tracking-tight sm:text-[2rem]">
                {article.article.title}
              </h1>
              <p className="mt-2 text-xs text-muted-foreground">
                Last updated {formatDateTime(article.article.updatedAt)}
              </p>

              <div className="mt-7 space-y-4 border-t border-border/70 pt-6 text-[15px] leading-[1.8] text-foreground/85">
                {paragraphs.map((p, i) => (
                  <p key={i} className="whitespace-pre-wrap">
                    {p}
                  </p>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 bg-muted/20 px-6 py-4 sm:px-9">
              <Button asChild variant="ghost" size="sm" className="rounded-lg">
                <Link href={portalHref("/portal/kb", tenantSlug)}>
                  <ArrowLeft className="h-3.5 w-3.5" /> All articles
                </Link>
              </Button>
              <Button asChild size="sm">
                <Link href={portalHref("/portal#request", tenantSlug)}>
                  <MessageSquareText className="h-3.5 w-3.5" /> Submit a ticket
                </Link>
              </Button>
            </div>
          </article>
        </div>

        <aside className="space-y-5 lg:sticky lg:top-24">
          <Card>
            <CardContent className="p-5">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <LifeBuoy className="h-4 w-4" />
              </span>
              <h2 className="mt-3 text-sm font-semibold tracking-tight">
                Still need help?
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Our support team usually replies within business hours. Send us
                the details and we&apos;ll take it from there.
              </p>
              <Button asChild size="sm" className="mt-3.5 w-full">
                <Link href={portalHref("/portal#request", tenantSlug)}>
                  <MessageSquareText className="h-3.5 w-3.5" /> Submit a ticket
                </Link>
              </Button>
              {branding.supportEmail && (
                <a
                  href={`mailto:${branding.supportEmail}`}
                  className="mt-3 flex items-center justify-center gap-1.5 text-xs font-medium text-primary hover:underline"
                >
                  <Mail className="h-3.5 w-3.5" /> {branding.supportEmail}
                </a>
              )}
            </CardContent>
          </Card>

          {related.length > 0 && (
            <Card>
              <CardContent className="p-5">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <BookOpen className="h-4 w-4 text-primary" /> Related articles
                </h2>
                <ul className="mt-3 space-y-2.5">
                  {related.map((r) => (
                    <li key={r.id}>
                      <Link
                        href={portalHref(`/portal/kb/${r.slug}`, tenantSlug)}
                        className="group flex items-start gap-2 text-sm"
                      >
                        <ArrowRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
                        <span className="min-w-0">
                          <span className="block font-medium leading-snug group-hover:text-primary">
                            {r.title}
                          </span>
                          <span className="mt-0.5 block text-[11px] text-muted-foreground">
                            {r.viewCount} views ·{" "}
                            {formatRelative(article.article.updatedAt)}
                          </span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </aside>
      </div>
    </PortalShell>
  );
}
