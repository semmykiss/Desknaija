import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { ArrowRight, BookOpen, Eye, LifeBuoy, MessageSquareText, Search } from "lucide-react";
import { db } from "@/lib/db";
import { kbArticles, kbCategories } from "@/lib/db/schema";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PortalShell } from "@/components/portal-shell";
import { getPortalContext, resolvePortalPageTenant } from "@/lib/portal";
import { portalHref } from "@/lib/portal-shared";
import { listPortalKbCategories } from "@/lib/portal-data";
import { cn, formatRelative } from "@/lib/utils";

export const dynamic = "force-dynamic";

function excerpt(body: string): string {
  return body.replace(/\s+/g, " ").trim().slice(0, 155) + (body.trim().length > 155 ? "…" : "");
}

export default async function PortalKbIndexPage({
  searchParams,
}: {
  searchParams: Promise<{ tenant?: string; q?: string; category?: string }>;
}) {
  const params = await searchParams;
  const q = (params.q ?? "").trim().slice(0, 120);
  const category = (params.category ?? "").trim().slice(0, 120);
  const tenant = await resolvePortalPageTenant(params.tenant);
  if (!tenant) notFound();
  const { branding } = getPortalContext(tenant);
  const slug = tenant.slug;

  const filters = [
    eq(kbArticles.tenantId, tenant.id),
    eq(kbArticles.published, true),
    q
      ? or(
          ilike(kbArticles.title, `%${q}%`),
          ilike(kbArticles.body, `%${q}%`),
          ilike(kbArticles.category, `%${q}%`),
          ilike(kbCategories.name, `%${q}%`)
        )
      : undefined,
    category
      ? or(
          eq(kbCategories.slug, category),
          sql`lower(${kbArticles.category}) = lower(${category})`
        )
      : undefined,
  ];

  const [categories, articles] = await Promise.all([
    listPortalKbCategories(tenant.id),
    db
      .select({
        id: kbArticles.id,
        title: kbArticles.title,
        slug: kbArticles.slug,
        body: kbArticles.body,
        legacyCategory: kbArticles.category,
        categoryName: kbCategories.name,
        categorySlug: kbCategories.slug,
        viewCount: kbArticles.viewCount,
        updatedAt: kbArticles.updatedAt,
      })
      .from(kbArticles)
      .leftJoin(kbCategories, eq(kbArticles.categoryId, kbCategories.id))
      .where(and(...filters))
      .orderBy(desc(kbArticles.viewCount), desc(kbArticles.updatedAt))
      .limit(100),
  ]);

  const activeCategories = categories.filter((c) => c.count > 0);
  const selectedCategory = activeCategories.find((c) => c.slug.toLowerCase() === category.toLowerCase());
  const heading = q
    ? `Search results for “${q}”`
    : selectedCategory
      ? selectedCategory.name
      : "Knowledge base";

  return (
    <PortalShell tenantSlug={slug} branding={branding} active="kb">
      <section className="relative mb-8 overflow-hidden rounded-3xl text-white shadow-[var(--shadow-lg)]">
        <div
          aria-hidden
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(135deg, hsl(var(--primary-deep)) 0%, hsl(var(--primary)) 55%, hsl(var(--ring)) 110%)",
          }}
        />
        <div aria-hidden className="absolute inset-0 bg-grid-dark opacity-50" />
        <div
          aria-hidden
          className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-white/10 blur-3xl"
        />
        <div className="relative px-6 py-10 sm:px-10">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold tracking-tight ring-1 ring-inset ring-white/25 backdrop-blur-sm">
            <BookOpen className="h-3 w-3" /> {branding.brandName} help centre
          </span>
          <h1 className="mt-3.5 text-2xl font-bold tracking-tight text-white sm:text-3xl">Knowledge base</h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-white/85">
            Guides, troubleshooting steps and answers from our support team.
          </p>
          <form action="/portal/kb" method="GET" className="mt-6 flex flex-col gap-2 sm:flex-row">
            <input type="hidden" name="tenant" value={slug} />
            {category && <input type="hidden" name="category" value={category} />}
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                name="q"
                defaultValue={q}
                aria-label="Search help articles"
                placeholder="Search articles…"
                className="h-11 w-full rounded-xl border border-transparent bg-card pl-10 pr-3 text-sm text-foreground shadow-[var(--shadow-md)] outline-none transition focus-visible:ring-2 focus-visible:ring-white/60"
              />
            </div>
            <Button type="submit" className="h-11 rounded-xl bg-white px-5 font-semibold text-[hsl(var(--primary-deep))] hover:bg-white/90">
              Search
            </Button>
          </form>
        </div>
      </section>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_270px]">
        <div>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">{heading}</h2>
              <p className="text-xs text-muted-foreground">
                {articles.length} article{articles.length === 1 ? "" : "s"}
                {selectedCategory && !q ? ` in ${selectedCategory.name}` : ""}
              </p>
            </div>
            {(q || category) && (
              <Link
                href={portalHref("/portal/kb", slug)}
                className="text-xs font-medium text-primary hover:underline"
              >
                Clear filters
              </Link>
            )}
          </div>

          {articles.length === 0 ? (
            <Card>
              <CardContent className="flex flex-col items-center px-6 py-12 text-center">
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                  <BookOpen className="h-5 w-5" />
                </span>
                <h3 className="mt-4 font-semibold">No articles found</h3>
                <p className="mt-1 max-w-sm text-sm text-muted-foreground">
                  {q || category
                    ? "Try a different search or browse all categories. Our team is also happy to help directly."
                    : "No help articles have been published yet. Submit a ticket and we'll get back to you."}
                </p>
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  <Button asChild variant="brand" size="sm">
                    <Link href={portalHref("/portal#request", slug)}>
                      <MessageSquareText className="h-3.5 w-3.5" /> Submit a ticket
                    </Link>
                  </Button>
                  {(q || category) && (
                    <Button asChild variant="outline" size="sm">
                      <Link href={portalHref("/portal/kb", slug)}>View all articles</Link>
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ) : (
            <ul className="space-y-3">
              {articles.map((article) => {
                const categoryName = article.categoryName ?? article.legacyCategory;
                return (
                  <li key={article.id}>
                    <Link
                      href={portalHref(`/portal/kb/${article.slug}`, slug)}
                      className="group block rounded-2xl border border-border/70 bg-card p-5 shadow-[var(--shadow-xs)] transition-all hover:-translate-y-0.5 hover:border-primary/35 hover:shadow-[var(--shadow-md)]"
                    >
                      <div className="flex items-start gap-4">
                        <span className="mt-0.5 hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary/15 to-primary/5 text-primary ring-1 ring-inset ring-primary/20 transition-transform duration-200 group-hover:scale-105 sm:flex">
                          <BookOpen className="h-4 w-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            {categoryName && (
                              <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-semibold text-primary ring-1 ring-inset ring-primary/15">
                                {categoryName}
                              </span>
                            )}
                            {article.viewCount > 0 && (
                              <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                                <Eye className="h-3 w-3" /> {article.viewCount} views
                              </span>
                            )}
                          </div>
                          <h3 className="mt-1.5 text-base font-semibold tracking-tight group-hover:text-primary">
                            {article.title}
                          </h3>
                          <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-muted-foreground">
                            {excerpt(article.body)}
                          </p>
                          <p className="mt-2.5 text-[11px] text-muted-foreground">
                            Updated {formatRelative(article.updatedAt)}
                          </p>
                        </div>
                        <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <aside className="space-y-5 lg:sticky lg:top-24">
          <Card>
            <CardContent className="p-5">
              <h2 className="text-sm font-semibold tracking-tight">Browse by category</h2>
              <div className="mt-3 space-y-1">
                <Link
                  href={portalHref("/portal/kb", slug)}
                  className={cn(
                    "flex items-center justify-between rounded-lg px-2.5 py-2 text-sm transition-colors",
                    !category ? "bg-primary/10 font-medium text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"
                  )}
                >
                  <span>All articles</span>
                  <span className="text-[11px] opacity-70">{activeCategories.reduce((sum, c) => sum + c.count, 0)}</span>
                </Link>
                {activeCategories.map((c) => (
                  <Link
                    key={c.slug}
                    href={portalHref(`/portal/kb?category=${encodeURIComponent(c.slug)}`, slug)}
                    className={cn(
                      "flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-sm transition-colors",
                      category.toLowerCase() === c.slug.toLowerCase()
                        ? "bg-primary/10 font-medium text-primary"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    )}
                  >
                    <span className="truncate">{c.name}</span>
                    <span className="shrink-0 text-[11px] opacity-70">{c.count}</span>
                  </Link>
                ))}
                {activeCategories.length === 0 && (
                  <p className="px-1 py-2 text-xs text-muted-foreground">Categories will appear here once articles are published.</p>
                )}
              </div>
            </CardContent>
          </Card>

          <Card className="border-primary/25 bg-gradient-to-br from-primary/[0.07] to-primary/[0.03]">
            <CardContent className="p-5">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-primary/15 to-primary/5 text-primary ring-1 ring-inset ring-primary/20">
                <LifeBuoy className="h-4 w-4" />
              </span>
              <h2 className="mt-3 text-sm font-semibold tracking-tight">Still need a hand?</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Can&apos;t find what you need? Send us the details and we&apos;ll follow up by email.
              </p>
              <Button asChild variant="brand" size="sm" className="mt-3.5 w-full rounded-lg">
                <Link href={portalHref("/portal#request", slug)}>
                  <MessageSquareText className="h-3.5 w-3.5" /> Submit a ticket
                </Link>
              </Button>
            </CardContent>
          </Card>
        </aside>
      </div>
    </PortalShell>
  );
}
