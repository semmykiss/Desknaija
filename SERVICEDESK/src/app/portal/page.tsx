import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import {
  ArrowRight,
  BookOpen,
  Clock,
  Eye,
  Lifebuoy,
  Envelope,
  ChatText,
  MagnifyingGlass,
  ShieldCheck,
} from "@phosphor-icons/react/ssr";
import { db } from "@/lib/db";
import { kbArticles, kbCategories } from "@/lib/db/schema";
import { Button } from "@/components/ui/button";
import { PortalHero, PortalShell } from "@/components/portal-shell";
import { PortalTicketForm } from "@/components/portal-ticket-form";
import { PortalTrackForm } from "@/components/portal-track-form";
import { PortalRecentTickets } from "@/components/portal-recent-tickets";
import { getPortalContext, resolvePortalPageTenant } from "@/lib/portal";
import { isFeatureEnabled } from "@/lib/features";
import { portalHref } from "@/lib/portal-shared";
import {
  listPortalCustomFields,
  listPortalKbCategories,
  listPortalServices,
  listPortalTicketTypes,
} from "@/lib/portal-data";
import { formatRelative } from "@/lib/utils";

export const dynamic = "force-dynamic";

function hoursSummary(days: number[], start: string, end: string): string {
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const active = [...new Set(days)]
    .sort((a, b) => a - b)
    .map((d) => names[d])
    .filter(Boolean);
  if (active.length === 0) return "Support hours are listed by our team";
  const label =
    active.length >= 5 && active.join(",") === "Mon,Tue,Wed,Thu,Fri"
      ? "Mon-Fri"
      : active.join(",");
  return `${label}, ${start}-${end} WAT`;
}

export default async function PortalPage({
  searchParams,
}: {
  searchParams: Promise<{
    tenant?: string;
    t?: string;
    q?: string;
    service?: string;
  }>;
}) {
  const params = await searchParams;
  const q = (params.q ?? "").trim().slice(0, 120);
  const tenant = await resolvePortalPageTenant(params.tenant ?? params.t);
  if (!tenant) notFound();
  const { settings, branding, terminology } = getPortalContext(tenant);
  const slug = tenant.slug;
  const customFieldsEnabled = isFeatureEnabled("customFields", tenant.settings);

  const searchFilter = q
    ? or(
        ilike(kbArticles.title, `%${q}%`),
        ilike(kbArticles.body, `%${q}%`),
        ilike(kbArticles.category, `%${q}%`),
        ilike(kbCategories.name, `%${q}%`),
      )
    : undefined;

  const [
    services,
    ticketTypes,
    customFields,
    categories,
    articles,
    articleCountRows,
  ] = await Promise.all([
    listPortalServices(tenant.id),
    customFieldsEnabled
      ? listPortalTicketTypes(tenant.id)
      : Promise.resolve([]),
    customFieldsEnabled
      ? listPortalCustomFields(tenant.id)
      : Promise.resolve([]),
    listPortalKbCategories(tenant.id),
    db
      .select({
        id: kbArticles.id,
        title: kbArticles.title,
        slug: kbArticles.slug,
        legacyCategory: kbArticles.category,
        categoryName: kbCategories.name,
        categorySlug: kbCategories.slug,
        viewCount: kbArticles.viewCount,
        updatedAt: kbArticles.updatedAt,
      })
      .from(kbArticles)
      .leftJoin(kbCategories, eq(kbArticles.categoryId, kbCategories.id))
      .where(
        and(
          eq(kbArticles.tenantId, tenant.id),
          eq(kbArticles.published, true),
          searchFilter,
        ),
      )
      .orderBy(desc(kbArticles.viewCount), desc(kbArticles.updatedAt))
      .limit(q ? 8 : 6),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(kbArticles)
      .where(
        and(eq(kbArticles.tenantId, tenant.id), eq(kbArticles.published, true)),
      ),
  ]);

  const publishedCount = Number(articleCountRows[0]?.total ?? 0);
  const initialServiceId = services.find((s) => s.slug === params.service)?.id;
  const supportHours = hoursSummary(
    settings.businessHours.days,
    settings.businessHours.start,
    settings.businessHours.end,
  );
  const activeCategories = categories.filter((c) => c.count > 0).slice(0, 8);
  const featuredServices = services.slice(0, 6);
  const ticketWord = terminology.ticketSingular.toLowerCase();

  return (
    <PortalShell
      tenantSlug={slug}
      branding={branding}
      active="home"
      terminology={terminology}
      hero={
        <PortalHero
          eyebrow={`${branding.brandName} support`}
          title={
            <>
              How can we help with your {ticketWord}?{" "}
              <em className="italic" style={{ color: "#A9C3D6" }}>
                We&apos;re here.
              </em>
            </>
          }
          description={branding.welcome}
          actions={
            <>
              <Button
                asChild
                className="h-12 rounded-full px-7 text-sm font-semibold shadow-lg shadow-black/25 hover:brightness-105"
                style={{ backgroundColor: "#315D79", color: "#FFFFFF" }}
              >
                <a href="#request">
                  <ChatText className="h-4 w-4" /> Submit a request
                </a>
              </Button>
              <Link
                href={portalHref("/portal/kb", slug)}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-full border border-white/15 px-7 text-sm font-medium text-[#E9EDF1] transition-colors hover:border-white/30 hover:bg-white/[0.05]"
              >
                <BookOpen className="h-4 w-4" /> Browse help articles
              </Link>
            </>
          }
          meta={
            <>
              <span className="inline-flex items-center gap-2">
                <ShieldCheck
                  className="h-3.5 w-3.5"
                  style={{ color: "#A9C3D6" }}
                />{" "}
                Private ticket tracking link
              </span>
              <span className="inline-flex items-center gap-2">
                <Clock className="h-3.5 w-3.5" style={{ color: "#A9C3D6" }} />{" "}
                {supportHours}
              </span>
              {branding.supportEmail && (
                <a
                  href={`mailto:${branding.supportEmail}`}
                  className="inline-flex items-center gap-2 transition-colors hover:text-white"
                >
                  <Envelope
                    className="h-3.5 w-3.5"
                    style={{ color: "#A9C3D6" }}
                  />{" "}
                  {branding.supportEmail}
                </a>
              )}
            </>
          }
        />
      }
    >
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] lg:gap-8">
        {/* Ticket intake */}
        <section
          id="request"
          className="relative scroll-mt-28 overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm"
        >
          <div
            className="pointer-events-none absolute inset-x-12 top-0 h-px bg-gradient-to-r from-transparent via-primary/45 to-transparent"
            aria-hidden="true"
          />
          <div className="p-6 sm:p-8">
            <div className="mb-7 flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3.5">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-primary/20 bg-primary/[0.05] text-primary">
                  <ChatText className="h-[18px] w-[18px]" />
                </span>
                <div>
                  <h2 className="font-display text-[1.55rem] leading-tight tracking-tight">
                    Submit a {ticketWord}
                  </h2>
                  <p className="mt-1 text-[13px] text-muted-foreground">
                    Tell us what you need. We&apos;ll route it to the right
                    team.
                  </p>
                </div>
              </div>
              <span className="hidden items-center gap-1.5 rounded-full border border-border/70 px-3 py-1 text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground sm:inline-flex">
                <BookOpen className="h-3 w-3" /> {publishedCount} article
                {publishedCount === 1 ? "" : "s"}
              </span>
            </div>

            <PortalTicketForm
              tenantSlug={slug}
              services={services.map((s) => ({
                id: s.id,
                name: s.name,
                slug: s.slug,
                departmentId: s.departmentId,
              }))}
              initialServiceId={initialServiceId}
              ticketTypes={ticketTypes}
              customFields={customFields}
              attachmentsEnabled={isFeatureEnabled(
                "attachments",
                tenant.settings,
              )}
              maxAttachmentMb={Math.round(
                Number(process.env.ATTACHMENT_MAX_MB) > 0
                  ? Number(process.env.ATTACHMENT_MAX_MB)
                  : 10,
              )}
            />
          </div>
        </section>

        {/* Track + recent + contact */}
        <div className="space-y-5">
          <section className="rounded-2xl border border-border/70 bg-card p-6 shadow-sm">
            <div className="mb-5 flex items-start gap-3.5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-primary/20 bg-primary/[0.05] text-primary">
                <Lifebuoy className="h-[18px] w-[18px]" />
              </span>
              <div>
                <h2 className="font-display text-[1.35rem] leading-tight tracking-tight">
                  Track an existing request
                </h2>
                <p className="mt-1 text-[13px] text-muted-foreground">
                  Use your ticket number and email.
                </p>
              </div>
            </div>
            <PortalTrackForm tenantSlug={slug} />
            <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
              Your ticket number is in your confirmation email, for example
              {""}
              <span className="mx-1 rounded border border-border/70 bg-muted/50 px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground">
                #01042
              </span>
              .
            </p>
          </section>

          <PortalRecentTickets tenantSlug={slug} />

          <section className="rounded-2xl border border-border/70 bg-muted/25 p-5">
            <p className="flex items-center gap-2 text-sm font-semibold tracking-tight">
              <ShieldCheck className="h-4 w-4 text-primary" />
              Keep your ticket link private
            </p>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              Every ticket has its own private link. Anyone with the link can
              view the conversation and shared files, so only share it with
              people who should see the request.
            </p>
            {branding.supportEmail && (
              <a
                href={`mailto:${branding.supportEmail}`}
                className="mt-3.5 inline-flex items-center gap-1.5 text-xs font-medium text-primary underline-offset-4 hover:underline"
              >
                <Envelope className="h-3.5 w-3.5" /> {branding.supportEmail}
              </a>
            )}
          </section>
        </div>
      </div>

      {/* Services preview */}
      {featuredServices.length > 0 && (
        <section className="mt-16">
          <div className="mb-7 flex flex-wrap items-end justify-between gap-3 border-b border-border/70 pb-5">
            <div>
              <p className="flex items-center gap-3 text-[10.5px] font-medium uppercase tracking-[0.28em] text-muted-foreground">
                <span className="h-px w-6 bg-primary/50" aria-hidden="true" />
                Services
              </p>
              <h2 className="font-display mt-4 text-[1.9rem] leading-tight tracking-tight">
                Start with the right team.
              </h2>
              <p className="mt-2 text-sm text-muted-foreground">
                Pick a service to open a request with the team that owns it.
              </p>
            </div>
            <Link
              href={portalHref("/portal/services", slug)}
              className="inline-flex items-center gap-1.5 text-[13px] font-medium text-primary underline-offset-4 transition-colors hover:underline"
            >
              All services <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {featuredServices.map((service) => (
              <Link
                key={service.id}
                href={portalHref(
                  `/portal?service=${encodeURIComponent(service.slug)}#request`,
                  slug,
                )}
                className="group flex flex-col rounded-xl border border-border/70 bg-card p-6 transition-all duration-300 hover:-translate-y-0.5 hover:border-primary/35 hover:shadow-md"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors group-hover:border-primary/30 group-hover:text-primary">
                  <Lifebuoy className="h-4 w-4" />
                </span>
                <span className="font-display mt-5 text-[1.25rem] leading-snug tracking-tight">
                  {service.name}
                </span>
                <span className="mt-1.5 line-clamp-2 flex-1 text-[13px] leading-relaxed text-muted-foreground">
                  {service.description ||
                    "Start a request and our team will take it from here."}
                </span>
                <span className="mt-5 inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">
                  Request this service
                  <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Knowledge base */}
      <section className="mt-16">
        <div className="mb-7 flex flex-wrap items-end justify-between gap-3 border-b border-border/70 pb-5">
          <div>
            <p className="flex items-center gap-3 text-[10.5px] font-medium uppercase tracking-[0.28em] text-muted-foreground">
              <span className="h-px w-6 bg-primary/50" aria-hidden="true" />
              {q ? "Search results" : "Help centre"}
            </p>
            <h2 className="font-display mt-4 text-[1.9rem] leading-tight tracking-tight">
              {q ? `Results for “${q}”` : terminology.kbLabel}
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Guides and answers from the support team.
            </p>
          </div>
          <Link
            href={portalHref("/portal/kb", slug)}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-primary underline-offset-4 transition-colors hover:underline"
          >
            Browse all articles <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm">
          <div className="p-5 sm:p-6">
            <form
              action="/portal/kb"
              method="GET"
              className="flex flex-col gap-2.5 sm:flex-row"
            >
              <input type="hidden" name="tenant" value={slug} />
              <div className="relative flex-1">
                <MagnifyingGlass className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  name="q"
                  defaultValue={q}
                  aria-label="Search help articles"
                  placeholder="Search help articles"
                  className="h-11 w-full rounded-lg border border-border/80 bg-background pl-10 pr-3 text-sm outline-none transition focus-visible:border-primary/60 focus-visible:ring-1 focus-visible:ring-primary/25"
                />
              </div>
              <Button type="submit" className="h-11 rounded-full px-6">
                Search articles
              </Button>
            </form>

            {activeCategories.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-1.5">
                {activeCategories.map((category) => (
                  <Link
                    key={category.slug}
                    href={portalHref(
                      `/portal/kb?category=${encodeURIComponent(category.slug)}`,
                      slug,
                    )}
                    className="rounded-full border border-border/70 px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/35 hover:text-primary"
                  >
                    {category.name}
                    <span className="ml-1.5 tabular-nums opacity-60">
                      {category.count}
                    </span>
                  </Link>
                ))}
              </div>
            )}

            <div className="mt-5 border-t border-border/70 pt-5">
              {articles.length === 0 ? (
                <div className="flex flex-col items-center rounded-xl border border-dashed border-border/80 bg-muted/20 px-4 py-10 text-center">
                  <span className="flex h-11 w-11 items-center justify-center rounded-full border border-primary/20 bg-primary/[0.05] text-primary">
                    <BookOpen className="h-4 w-4" />
                  </span>
                  <p className="mt-4 text-sm text-muted-foreground">
                    {q
                      ? "No articles matched your search. "
                      : "No published help articles yet. "}
                    <a
                      href="#request"
                      className="font-medium text-primary underline-offset-4 hover:underline"
                    >
                      Submit a ticket
                    </a>{" "}
                    and we&apos;ll help directly.
                  </p>
                </div>
              ) : (
                <ul className="grid gap-3 sm:grid-cols-2">
                  {articles.map((article) => {
                    const categoryName =
                      article.categoryName ?? article.legacyCategory;
                    return (
                      <li key={article.id}>
                        <Link
                          href={portalHref(`/portal/kb/${article.slug}`, slug)}
                          className="group flex h-full items-start gap-3.5 rounded-xl border border-border/70 bg-card p-4 transition-colors hover:border-primary/35"
                        >
                          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors group-hover:border-primary/30 group-hover:text-primary">
                            <BookOpen className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="font-display block text-[16px] font-medium leading-snug tracking-tight transition-colors group-hover:text-primary">
                              {article.title}
                            </span>
                            <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                              {categoryName && <span>{categoryName}</span>}
                              <span className="inline-flex items-center gap-1">
                                <Eye className="h-3 w-3" /> {article.viewCount}
                              </span>
                              <span>
                                Updated {formatRelative(article.updatedAt)}
                              </span>
                            </span>
                          </span>
                          <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-muted-foreground transition-all group-hover:translate-x-0.5 group-hover:text-primary" />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
              {q && (
                <div className="mt-4 text-center">
                  <Link
                    href={portalHref("/portal", slug)}
                    className="text-xs font-medium text-primary underline-offset-4 hover:underline"
                  >
                    Clear search
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    </PortalShell>
  );
}
