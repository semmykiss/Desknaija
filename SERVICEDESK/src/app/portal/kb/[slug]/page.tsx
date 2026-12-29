import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Clock,
  Eye,
  Lifebuoy,
  Envelope,
  ChatText,
} from "@phosphor-icons/react/ssr";
import { db } from "@/lib/db";
import { kbArticles, kbCategories } from "@/lib/db/schema";
import { Button } from "@/components/ui/button";
import { PortalHero, PortalShell } from "@/components/portal-shell";
import { getPortalContext, resolvePortalPageTenant } from "@/lib/portal";
import { portalHref } from "@/lib/portal-shared";
import { formatDateTime } from "@/lib/utils";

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
      hero={
        <PortalHero
          compact
          eyebrow={
            <>
              {terminology.kbLabel}
              {categoryName ? ` · ${categoryName}` : ""}
            </>
          }
          title={article.article.title}
          meta={
            <>
              <span className="inline-flex items-center gap-1.5">
                <Eye
                  className="h-3.5 w-3.5"
                  style={{ color: "#A9C3D6" }}
                />{" "}
                {views} view{views === 1 ? "" : "s"}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Clock
                  className="h-3.5 w-3.5"
                  style={{ color: "#A9C3D6" }}
                />{" "}
                {readMinutes(article.article.body)} min read
              </span>
              <span>Last updated {formatDateTime(article.article.updatedAt)}</span>
            </>
          }
          actions={
            <>
              <Button
                asChild
                className="h-11 rounded-full px-6 text-sm font-semibold shadow-lg shadow-black/25 hover:brightness-105"
                style={{ backgroundColor: "#315D79", color: "#FFFFFF" }}
              >
                <Link href={portalHref("/portal#request", tenantSlug)}>
                  <ChatText className="h-4 w-4" /> Submit a ticket
                </Link>
              </Button>
              <Link
                href={portalHref("/portal/kb", tenantSlug)}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-white/15 px-6 text-sm font-medium text-[#E9EDF1] transition-colors hover:border-white/30 hover:bg-white/[0.05]"
              >
                <ArrowLeft className="h-4 w-4" /> All articles
              </Link>
            </>
          }
        />
      }
    >
      <nav
        aria-label="Breadcrumb"
        className="mb-6 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground"
      >
        <Link
          href={portalHref("/portal", tenantSlug)}
          className="transition-colors hover:text-foreground"
        >
          Help centre
        </Link>
        <span aria-hidden>/</span>
        <Link
          href={portalHref("/portal/kb", tenantSlug)}
          className="transition-colors hover:text-foreground"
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
              className="transition-colors hover:text-foreground"
            >
              {categoryName}
            </Link>
          </>
        )}
        <span aria-hidden>/</span>
        <span className="truncate text-foreground/70">
          {article.article.title}
        </span>
      </nav>

      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_270px]">
        <div>
          <article className="relative overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm">
            <div
              className="pointer-events-none absolute inset-x-14 top-0 h-px bg-gradient-to-r from-transparent via-primary/45 to-transparent"
              aria-hidden="true"
            />
            <div className="p-6 sm:p-10">
              <div className="space-y-4 text-[15px] leading-[1.85] text-foreground/85">
                {paragraphs.map((p, i) => (
                  <p key={i} className="whitespace-pre-wrap">
                    {p}
                  </p>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 bg-muted/20 px-6 py-4 sm:px-10">
              <Link
                href={portalHref("/portal/kb", tenantSlug)}
                className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> All articles
              </Link>
              <Button asChild size="sm" className="rounded-full px-4">
                <Link href={portalHref("/portal#request", tenantSlug)}>
                  <ChatText className="h-3.5 w-3.5" /> Submit a ticket
                </Link>
              </Button>
            </div>
          </article>
        </div>

        <aside className="space-y-5 lg:sticky lg:top-24">
          <div className="rounded-xl border border-border/70 bg-muted/25 p-5">
            <span className="flex h-10 w-10 items-center justify-center rounded-full border border-primary/20 bg-primary/[0.05] text-primary">
              <Lifebuoy className="h-4 w-4" />
            </span>
            <h2 className="font-display mt-4 text-[1.2rem] leading-snug tracking-tight">
              Still need help?
            </h2>
            <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
              Our support team usually replies within business hours. Send us
              the details and we&apos;ll take it from there.
            </p>
            <Button asChild size="sm" className="mt-4 w-full rounded-full">
              <Link href={portalHref("/portal#request", tenantSlug)}>
                <ChatText className="h-3.5 w-3.5" /> Submit a ticket
              </Link>
            </Button>
            {branding.supportEmail && (
              <a
                href={`mailto:${branding.supportEmail}`}
                className="mt-3.5 flex items-center justify-center gap-1.5 text-xs font-medium text-primary underline-offset-4 hover:underline"
              >
                <Envelope className="h-3.5 w-3.5" /> {branding.supportEmail}
              </a>
            )}
          </div>

          {related.length > 0 && (
            <div className="rounded-xl border border-border/70 bg-card p-5">
              <h2 className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">
                <BookOpen className="h-3.5 w-3.5 text-primary" /> Related
                articles
              </h2>
              <ul className="mt-4 space-y-3.5">
                {related.map((r) => (
                  <li key={r.id}>
                    <Link
                      href={portalHref(`/portal/kb/${r.slug}`, tenantSlug)}
                      className="group flex items-start gap-2.5 text-sm"
                    >
                      <ArrowRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground transition-all group-hover:translate-x-0.5 group-hover:text-primary" />
                      <span className="min-w-0">
                        <span className="block text-[13.5px] font-medium leading-snug transition-colors group-hover:text-primary">
                          {r.title}
                        </span>
                        <span className="mt-1 block text-[11px] text-muted-foreground">
                          {r.viewCount} views
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </PortalShell>
  );
}
