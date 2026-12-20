import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import {
  ArrowRight,
  BookOpen,
  Clock,
  Eye,
  LifeBuoy,
  Mail,
  MessageSquareText,
  Search,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { db } from "@/lib/db";
import { kbArticles, kbCategories } from "@/lib/db/schema";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PortalShell } from "@/components/portal-shell";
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
  const active = [...new Set(days)].sort((a, b) => a - b).map((d) => names[d]).filter(Boolean);
  if (active.length === 0) return "Support hours are listed by our team";
  const label =
    active.length >= 5 && active.join(",") === "Mon,Tue,Wed,Thu,Fri"
      ? "Mon–Fri"
      : active.join(", ");
  return `${label}, ${start}–${end} WAT`;
}

export default async function PortalPage({
  searchParams,
}: {
  searchParams: Promise<{ tenant?: string; t?: string; q?: string; service?: string }>;
}) {
  const params = await searchParams;
  const q = (params.q ?? "").trim().slice(0, 120);
  const tenant = await resolvePortalPageTenant(params.tenant ?? params.t);
  if (!tenant) notFound();
  const { settings, branding } = getPortalContext(tenant);
  const slug = tenant.slug;
  const customFieldsEnabled = isFeatureEnabled("customFields", tenant.settings);

  const searchFilter = q
    ? or(
        ilike(kbArticles.title, `%${q}%`),
        ilike(kbArticles.body, `%${q}%`),
        ilike(kbArticles.category, `%${q}%`),
        ilike(kbCategories.name, `%${q}%`)
      )
    : undefined;

  const [services, ticketTypes, customFields, categories, articles, articleCountRows] = await Promise.all([
    listPortalServices(tenant.id),
    customFieldsEnabled ? listPortalTicketTypes(tenant.id) : Promise.resolve([]),
    customFieldsEnabled ? listPortalCustomFields(tenant.id) : Promise.resolve([]),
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
      .where(and(eq(kbArticles.tenantId, tenant.id), eq(kbArticles.published, true), searchFilter))
      .orderBy(desc(kbArticles.viewCount), desc(kbArticles.updatedAt))
      .limit(q ? 8 : 6),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(kbArticles)
      .where(and(eq(kbArticles.tenantId, tenant.id), eq(kbArticles.published, true))),
  ]);

  const publishedCount = Number(articleCountRows[0]?.total ?? 0);
  const initialServiceId = services.find((s) => s.slug === params.service)?.id;
  const supportHours = hoursSummary(settings.businessHours.days, settings.businessHours.start, settings.businessHours.end);
  const activeCategories = categories.filter((c) => c.count > 0).slice(0, 8);
  const featuredServices = services.slice(0, 6);

  return (
    <PortalShell tenantSlug={slug} branding={branding} active="home">
      {/* Hero */}
      <section className="relative mb-8 overflow-hidden rounded-3xl border border-border/70 bg-card px-6 py-9 shadow-[var(--shadow-sm)] sm:px-10 sm:py-12">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-primary/15 blur-3xl"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-32 left-1/3 h-64 w-64 rounded-full bg-primary/10 blur-3xl"
        />
        <div className="relative max-w-2xl">
          <Badge variant="info" className="mb-4 gap-1.5">
            <Sparkles className="h-3 w-3" /> {branding.brandName} customer support
          </Badge>
          <h1 className="text-3xl font-bold tracking-tight sm:text-[2.35rem] sm:leading-[1.15]">
            How can we help you today?
          </h1>
          <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-muted-foreground">
            {branding.welcome}
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-primary" /> Private ticket tracking link
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-primary" /> {supportHours}
            </span>
            {branding.supportEmail && (
              <a
                href={`mailto:${branding.supportEmail}`}
                className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline"
              >
                <Mail className="h-3.5 w-3.5" /> {branding.supportEmail}
              </a>
            )}
          </div>
        </div>
      </section>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        {/* Ticket intake */}
        <Card id="request" className="scroll-mt-24">
          <CardContent className="p-6 sm:p-7">
            <div className="mb-5 flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <MessageSquareText className="h-4.5 w-4.5" />
                  </span>
                  <div>
                    <h2 className="text-lg font-semibold tracking-tight">Submit a ticket</h2>
                    <p className="text-xs text-muted-foreground">
                      Tell us what you need. We&apos;ll route it to the right team.
                    </p>
                  </div>
                </div>
              </div>
              <Badge variant="outline" className="hidden sm:inline-flex">
                {publishedCount} help article{publishedCount === 1 ? "" : "s"}
              </Badge>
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
              attachmentsEnabled={isFeatureEnabled("attachments", tenant.settings)}
              maxAttachmentMb={Math.round(Number(process.env.ATTACHMENT_MAX_MB) > 0 ? Number(process.env.ATTACHMENT_MAX_MB) : 10)}
            />
          </CardContent>
        </Card>

        {/* Track + recent + contact */}
        <div className="space-y-5">
          <Card>
            <CardContent className="p-6">
              <div className="mb-4 flex items-center gap-2">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <LifeBuoy className="h-4.5 w-4.5" />
                </span>
                <div>
                  <h2 className="font-semibold leading-tight">Track an existing request</h2>
                  <p className="text-xs text-muted-foreground">Use your ticket number and email.</p>
                </div>
              </div>
              <PortalTrackForm tenantSlug={slug} />
              <p className="mt-3 text-xs text-muted-foreground">
                Your ticket number is in your confirmation email, for example <span className="font-mono">#01042</span>.
              </p>
            </CardContent>
          </Card>

          <PortalRecentTickets tenantSlug={slug} />

          <Card className="border-primary/20 bg-primary/[0.045]">
            <CardContent className="p-5">
              <p className="flex items-center gap-2 text-sm font-semibold">
                <ShieldCheck className="h-4 w-4 text-primary" /> Your privacy matters
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                Every ticket gets a private link. Anyone with that link can view the conversation and shared files, so
                keep it to yourself.
              </p>
              {branding.supportEmail && (
                <a
                  href={`mailto:${branding.supportEmail}`}
                  className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
                >
                  <Mail className="h-3.5 w-3.5" /> {branding.supportEmail}
                </a>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Services preview */}
      {featuredServices.length > 0 && (
        <section className="mt-10">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-primary">Service catalogue</p>
              <h2 className="mt-1 text-xl font-semibold tracking-tight">What can we help with?</h2>
            </div>
            <Button asChild variant="link" className="h-auto p-0 text-sm">
              <Link href={portalHref("/portal/services", slug)}>
                All services <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {featuredServices.map((service) => (
              <Link
                key={service.id}
                href={portalHref(`/portal?service=${encodeURIComponent(service.slug)}#request`, slug)}
                className="group flex flex-col rounded-2xl border border-border/70 bg-card p-5 shadow-[var(--shadow-xs)] transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-[var(--shadow-md)]"
              >
                <span className="mb-3 flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <LifeBuoy className="h-4.5 w-4.5" />
                </span>
                <span className="font-semibold tracking-tight">{service.name}</span>
                <span className="mt-1 line-clamp-2 flex-1 text-sm text-muted-foreground">
                  {service.description || "Start a request and our team will take it from here."}
                </span>
                <span className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-primary">
                  Request this service <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Knowledge base */}
      <section className="mt-10">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-primary">Knowledge base</p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight">
              {q ? `Results for “${q}”` : "Answers to common questions"}
            </h2>
          </div>
          <Button asChild variant="link" className="h-auto p-0 text-sm">
            <Link href={portalHref("/portal/kb", slug)}>
              Browse all articles <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </Button>
        </div>

        <Card>
          <CardContent className="p-5 sm:p-6">
            <form action="/portal/kb" method="GET" className="flex flex-col gap-2 sm:flex-row">
              <input type="hidden" name="tenant" value={slug} />
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  name="q"
                  defaultValue={q}
                  aria-label="Search help articles"
                  placeholder="Search help articles — refunds, transfers, passwords…"
                  className="h-10 w-full rounded-[10px] border border-input bg-background pl-9 pr-3 text-sm shadow-xs outline-none transition focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25"
                />
              </div>
              <Button type="submit" variant="brand">
                Search articles
              </Button>
            </form>

            {activeCategories.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-1.5">
                {activeCategories.map((category) => (
                  <Link
                    key={category.slug}
                    href={portalHref(`/portal/kb?category=${encodeURIComponent(category.slug)}`, slug)}
                    className="rounded-full border border-border/70 bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/30 hover:bg-primary/10 hover:text-primary"
                  >
                    {category.name}
                    <span className="ml-1.5 font-medium opacity-70">{category.count}</span>
                  </Link>
                ))}
              </div>
            )}

            <div className="mt-5 border-t border-border/70 pt-4">
              {articles.length === 0 ? (
                <div className="rounded-xl border border-dashed bg-muted/20 px-4 py-6 text-center text-sm text-muted-foreground">
                  {q ? (
                    <>
                      No articles matched your search.{" "}
                      <a href="#request" className="font-medium text-primary hover:underline">
                        Submit a ticket
                      </a>{" "}
                      and we&apos;ll help directly.
                    </>
                  ) : (
                    <>
                      No published help articles yet.{" "}
                      <a href="#request" className="font-medium text-primary hover:underline">
                        Submit a ticket
                      </a>{" "}
                      instead.
                    </>
                  )}
                </div>
              ) : (
                <ul className="grid gap-2.5 sm:grid-cols-2">
                  {articles.map((article) => {
                    const categoryName = article.categoryName ?? article.legacyCategory;
                    return (
                      <li key={article.id}>
                        <Link
                          href={portalHref(`/portal/kb/${article.slug}`, slug)}
                          className="group flex h-full items-start gap-3 rounded-xl border border-border/60 bg-background/60 p-3.5 transition-all hover:border-primary/35 hover:bg-card hover:shadow-[var(--shadow-xs)]"
                        >
                          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                            <BookOpen className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-medium leading-snug tracking-tight group-hover:text-primary">
                              {article.title}
                            </span>
                            <span className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground">
                              {categoryName && <span>{categoryName}</span>}
                              <span className="inline-flex items-center gap-1">
                                <Eye className="h-3 w-3" /> {article.viewCount}
                              </span>
                              <span>Updated {formatRelative(article.updatedAt)}</span>
                            </span>
                          </span>
                          <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
              {q && (
                <div className="mt-3 text-center">
                  <Link href={portalHref("/portal", slug)} className="text-xs font-medium text-primary hover:underline">
                    Clear search
                  </Link>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </section>
    </PortalShell>
  );
}
