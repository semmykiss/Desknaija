import Link from "next/link";
import { db } from "@/lib/db";
import { kbArticles, tenants, services } from "@/lib/db/schema";
import { and, eq, ilike, or, sql, desc, asc } from "drizzle-orm";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BookOpen, MessageSquareText, ArrowRight, Sparkles, Search, LifeBuoy, Eye } from "lucide-react";
import { PortalTicketForm } from "@/components/portal-ticket-form";
import { PortalTrackForm } from "@/components/portal-track-form";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function PortalPage({ searchParams }: { searchParams: Promise<{ t?: string; q?: string; service?: string }> }) {
  const params = await searchParams;
  const q = (params.q ?? "").trim();
  const [tenant] = await db.select().from(tenants).limit(1);
  const settings = getSettings(tenant?.settings);

  // Phase 1g: active service catalogue for the request form.
  const serviceRows = tenant
    ? await db
        .select({ id: services.id, name: services.name, slug: services.slug })
        .from(services)
        .where(and(eq(services.tenantId, tenant.id), eq(services.isActive, true)))
        .orderBy(asc(services.position), asc(services.name))
    : [];
  const initialServiceId = serviceRows.find((s) => s.slug === params.service)?.id;

  const articles = await db
    .select()
    .from(kbArticles)
    .where(
      q
        ? and(eq(kbArticles.published, true), or(ilike(kbArticles.title, `%${q}%`), ilike(kbArticles.body, `%${q}%`)))
        : eq(kbArticles.published, true)
    )
    .orderBy(desc(kbArticles.viewCount))
    .limit(12);

  const categories = await db
    .select({ category: kbArticles.category, n: sql<number>`count(*)::int` })
    .from(kbArticles)
    .where(eq(kbArticles.published, true))
    .groupBy(kbArticles.category);

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="border-b bg-white">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-6">
          <Link href="/portal" className="flex items-center gap-2">
            <div className="gradient-brand flex h-8 w-8 items-center justify-center rounded-lg font-bold text-white">D</div>
            <span className="font-bold">{tenant?.name ? `${tenant.name} Help Centre` : "Support Portal"}</span>
          </Link>
          <Button variant="ghost" asChild><Link href="/login">Agent sign in</Link></Button>
        </div>
      </header>

      <section className="mx-auto max-w-5xl px-6 py-10">
        <div className="mb-8 text-center">
          <Badge variant="info" className="mb-3 gap-1"><Sparkles className="h-3 w-3" /> DeskNaija Customer Portal</Badge>
          <h1 className="text-3xl font-bold tracking-tight">How can we help you today?</h1>
          <p className="mx-auto mt-2 max-w-xl text-muted-foreground">
            {settings.portal?.welcome || "Submit a request, track its progress, and reply to our team — all in one place."}
          </p>
        </div>

        {/* Help centre search */}
        <Card className="mb-6">
          <CardContent className="p-5">
            <form action="/portal" method="GET" className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input name="q" defaultValue={q} placeholder="Search help articles — e.g. refund, transfer, password…" className="h-10 w-full rounded-md border border-input bg-background pl-9 pr-3 text-sm" />
              </div>
              <Button type="submit" className="gradient-brand">Search help centre</Button>
            </form>
            {categories.filter((c) => c.category).length > 0 && !q && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {categories.filter((c) => c.category).map((c) => (
                  <span key={c.category} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">{c.category} · {c.n}</span>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <div className="grid gap-6 md:grid-cols-2">
          <Card>
            <CardContent className="p-6">
              <div className="mb-4 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MessageSquareText className="h-5 w-5 text-primary" />
                  <h2 className="font-semibold">Submit a ticket</h2>
                </div>
                {serviceRows.length > 0 && (
                  <Link href="/portal/services" className="text-xs font-medium text-primary hover:underline">
                    Browse services
                  </Link>
                )}
              </div>
              <PortalTicketForm services={serviceRows} initialServiceId={initialServiceId} />
            </CardContent>
          </Card>

          <div className="space-y-6">
            <Card>
              <CardContent className="p-6">
                <div className="mb-4 flex items-center gap-2">
                  <LifeBuoy className="h-5 w-5 text-primary" />
                  <h2 className="font-semibold">Track an existing request</h2>
                </div>
                <PortalTrackForm />
                <p className="mt-3 text-xs text-muted-foreground">Use the ticket number from your confirmation email (e.g. #1004).</p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-6">
                <div className="mb-4 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BookOpen className="h-5 w-5 text-primary" />
                    <h2 className="font-semibold">{q ? `Results for “${q}”` : "Help articles"}</h2>
                  </div>
                  {q && <Link href="/portal" className="text-xs text-primary hover:underline">Clear search</Link>}
                </div>
                {articles.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {q ? "No articles matched your search. Try different words or submit a ticket." : "No published articles yet."}
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {articles.map((a) => (
                      <li key={a.id}>
                        <Link href={`/portal/kb/${a.slug}`} className="group flex items-start gap-2 text-sm hover:text-primary">
                          <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground group-hover:text-primary" />
                          <span className="min-w-0">
                            <span className="font-medium">{a.title}</span>
                            <span className="block text-xs text-muted-foreground">
                              {a.category ? `${a.category} · ` : ""}<Eye className="mr-0.5 inline h-3 w-3" /> {a.viewCount} views
                            </span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        </div>

        <p className="mt-10 text-center text-xs text-muted-foreground">
          {settings.portal?.supportEmail ? `Need more help? Email ${settings.portal.supportEmail}. ` : ""}Powered by DeskNaija
        </p>
      </section>
    </main>
  );
}
