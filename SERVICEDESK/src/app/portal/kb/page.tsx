import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import {
  ArrowRight,
  BookOpen,
  Eye,
  Lifebuoy,
  ChatText,
  MagnifyingGlass,
} from "@phosphor-icons/react/ssr";
import { db } from "@/lib/db";
import { kbArticles, kbCategories } from "@/lib/db/schema";
import { Button } from "@/components/ui/button";
import { PortalHero, PortalShell } from "@/components/portal-shell";
import { getPortalContext, resolvePortalPageTenant } from "@/lib/portal";
import { portalHref } from "@/lib/portal-shared";
import { listPortalKbCategories } from "@/lib/portal-data";
import { cn, formatRelative } from "@/lib/utils";

export const dynamic = "force-dynamic";

function excerpt(body: string): string {
  return (
    body.replace(/\s+/g, "").trim().slice(0, 155) +
    (body.trim().length > 155 ? "…" : "")
  );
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
  const { branding, terminology } = getPortalContext(tenant);
  const slug = tenant.slug;

  const filters = [
    eq(kbArticles.tenantId, tenant.id),
    eq(kbArticles.published, true),
    q
      ? or(
          ilike(kbArticles.title, `%${q}%`),
          ilike(kbArticles.body, `%${q}%`),
          ilike(kbArticles.category, `%${q}%`),
          ilike(kbCategories.name, `%${q}%`),
        )
      : undefined,
    category
      ? or(
          eq(kbCategories.slug, category),
          sql`lower(${kbArticles.category}) = lower(${category})`,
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
  const selectedCategory = activeCategories.find(
    (c) => c.slug.toLowerCase() === category.toLowerCase(),
  );
  const heading = q
    ? `Search results for “${q}”`
    : selectedCategory
      ? selectedCategory.name
      : "Knowledge base";

  return (
    <PortalShell
      tenantSlug={slug}
      branding={branding}
      active="kb"
      terminology={terminology}
      hero={
        <PortalHero
          eyebrow="Help centre"
          title={terminology.kbLabel}
          description="Guides, troubleshooting steps and answers from the support team."
          meta={
            <span className="inline-flex items-center gap-2">
              <BookOpen
                className="h-3.5 w-3.5"
                style={{ color: "#A9C3D6" }}
              />
              {articles.length} article{articles.length === 1 ? "" : "s"}{" "}
              {q
                ? `matching “${q}”`
                : selectedCategory
                  ? `in ${selectedCategory.name}`
                  : "published"}
            </span>
          }
        >
          <form
            action="/portal/kb"
            method="GET"
            className="mt-8 flex flex-col gap-3 sm:flex-row"
          >
            <input type="hidden" name="tenant" value={slug} />
            {category && (
              <input type="hidden" name="category" value={category} />
            )}
            <div className="relative flex-1">
              <MagnifyingGlass
                className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2"
                style={{ color: "#A9C3D6" }}
              />
              <input
                name="q"
                defaultValue={q}
                aria-label="Search help articles"
                placeholder="Search articles"
                className="h-12 w-full rounded-full border border-white/15 bg-white/[0.06] pl-11 pr-4 text-sm text-[#E9EDF1] outline-none transition placeholder:text-[#A9C3D6] focus-visible:border-[#A9C3D6]/70 focus-visible:bg-white/[0.09]"
              />
            </div>
            <Button
              type="submit"
              className="h-12 rounded-full px-7 text-sm font-semibold shadow-lg shadow-black/25 hover:brightness-105"
              style={{ backgroundColor: "#315D79", color: "#FFFFFF" }}
            >
              Search
            </Button>
          </form>
        </PortalHero>
      }
    >
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_270px]">
        <div>
          <div className="mb-5 flex flex-wrap items-end justify-between gap-2 border-b border-border/70 pb-4">
            <div>
              <h2 className="font-display text-[1.6rem] leading-tight tracking-tight">
                {heading}
              </h2>
              <p className="mt-1 text-xs uppercase tracking-[0.14em] text-muted-foreground">
                {articles.length} article{articles.length === 1 ? "" : "s"}
                {selectedCategory && !q ? ` in ${selectedCategory.name}` : ""}
              </p>
            </div>
            {(q || category) && (
              <Link
                href={portalHref("/portal/kb", slug)}
                className="text-xs font-medium text-primary underline-offset-4 hover:underline"
              >
                Clear filters
              </Link>
            )}
          </div>

          {articles.length === 0 ? (
            <div className="flex flex-col items-center rounded-2xl border border-dashed border-border/80 bg-card px-6 py-14 text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-full border border-primary/20 bg-primary/[0.05] text-primary">
                <BookOpen className="h-5 w-5" />
              </span>
              <h3 className="font-display mt-4 text-xl tracking-tight">
                No articles found
              </h3>
              <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-muted-foreground">
                {q || category
                  ? "Try a different search or browse all categories. Our team is also happy to help directly."
                  : "No help articles have been published yet. Submit a ticket and we'll get back to you."}
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <Button asChild size="sm" className="rounded-full">
                  <Link href={portalHref("/portal#request", slug)}>
                    <ChatText className="h-3.5 w-3.5" /> Submit a
                    ticket
                  </Link>
                </Button>
                {(q || category) && (
                  <Button
                    asChild
                    variant="outline"
                    size="sm"
                    className="rounded-full"
                  >
                    <Link href={portalHref("/portal/kb", slug)}>
                      View all articles
                    </Link>
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <ul className="space-y-3">
              {articles.map((article) => {
                const categoryName =
                  article.categoryName ?? article.legacyCategory;
                return (
                  <li key={article.id}>
                    <Link
                      href={portalHref(`/portal/kb/${article.slug}`, slug)}
                      className="group block rounded-xl border border-border/70 bg-card p-5 transition-colors hover:border-primary/35"
                    >
                      <div className="flex items-start gap-4">
                        <span className="mt-0.5 hidden h-10 w-10 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors group-hover:border-primary/30 group-hover:text-primary sm:flex">
                          <BookOpen className="h-4 w-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2.5">
                            {categoryName && (
                              <span className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-primary">
                                {categoryName}
                              </span>
                            )}
                            {article.viewCount > 0 && (
                              <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                                <Eye className="h-3 w-3" /> {article.viewCount}{" "}
                                views
                              </span>
                            )}
                          </div>
                          <h3 className="font-display mt-1.5 text-[1.25rem] leading-snug tracking-tight transition-colors group-hover:text-primary">
                            {article.title}
                          </h3>
                          <p className="mt-1.5 line-clamp-2 text-[13.5px] leading-relaxed text-muted-foreground">
                            {excerpt(article.body)}
                          </p>
                          <p className="mt-2.5 text-[11px] text-muted-foreground">
                            Updated {formatRelative(article.updatedAt)}
                          </p>
                        </div>
                        <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground transition-all group-hover:translate-x-0.5 group-hover:text-primary" />
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <aside className="space-y-5 lg:sticky lg:top-24">
          <div className="rounded-xl border border-border/70 bg-card p-5">
            <h2 className="text-[10.5px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
              Browse by category
            </h2>
            <div className="mt-3.5 space-y-0.5">
              <Link
                href={portalHref("/portal/kb", slug)}
                className={cn(
                  "flex items-center justify-between rounded-lg px-2.5 py-2 text-[13.5px] transition-colors",
                  !category
                    ? "bg-primary/[0.07] font-medium text-primary"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                <span>All articles</span>
                <span className="text-[11px] tabular-nums opacity-70">
                  {activeCategories.reduce((sum, c) => sum + c.count, 0)}
                </span>
              </Link>
              {activeCategories.map((c) => (
                <Link
                  key={c.slug}
                  href={portalHref(
                    `/portal/kb?category=${encodeURIComponent(c.slug)}`,
                    slug,
                  )}
                  className={cn(
                    "flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[13.5px] transition-colors",
                    category.toLowerCase() === c.slug.toLowerCase()
                      ? "bg-primary/[0.07] font-medium text-primary"
                      : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                  )}
                >
                  <span className="truncate">{c.name}</span>
                  <span className="shrink-0 text-[11px] tabular-nums opacity-70">
                    {c.count}
                  </span>
                </Link>
              ))}
              {activeCategories.length === 0 && (
                <p className="px-1 py-2 text-xs text-muted-foreground">
                  Categories will appear here once articles are published.
                </p>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-border/70 bg-muted/25 p-5">
            <span className="flex h-10 w-10 items-center justify-center rounded-full border border-primary/20 bg-primary/[0.05] text-primary">
              <Lifebuoy className="h-4 w-4" />
            </span>
            <h2 className="font-display mt-4 text-[1.2rem] leading-snug tracking-tight">
              Still need help?
            </h2>
            <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
              Can&apos;t find what you need? Send us the details and we&apos;ll
              follow up by email.
            </p>
            <Button asChild size="sm" className="mt-4 w-full rounded-full">
              <Link href={portalHref("/portal#request", slug)}>
                <ChatText className="h-3.5 w-3.5" /> Submit a ticket
              </Link>
            </Button>
          </div>
        </aside>
      </div>
    </PortalShell>
  );
}
