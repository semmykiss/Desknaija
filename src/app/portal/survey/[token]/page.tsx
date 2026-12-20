import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { Star } from "lucide-react";
import { db } from "@/lib/db";
import { tickets, tenants } from "@/lib/db/schema";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PortalShell } from "@/components/portal-shell";
import { SurveyForm } from "@/components/survey-form";
import { getPortalContext, resolvePortalPageTenant, resolvePortalTenant } from "@/lib/portal";
import { portalHref } from "@/lib/portal-shared";
import { cn, ticketNumber } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function SurveyPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ tenant?: string }>;
}) {
  const { token } = await params;
  const { tenant: tenantRef } = await searchParams;

  const [row] = await db
    .select({ ticket: tickets, tenant: tenants })
    .from(tickets)
    .innerJoin(tenants, eq(tickets.tenantId, tenants.id))
    .where(eq(tickets.csatToken, token))
    .limit(1);

  // An explicit `?tenant=` must resolve and match the survey's workspace;
  // unknown or mismatched references return 404 instead of leaking another
  // workspace's branding or survey.
  let requested: Awaited<ReturnType<typeof resolvePortalTenant>> = null;
  if (tenantRef?.trim()) {
    requested = await resolvePortalTenant(tenantRef);
    if (!requested) notFound();
    if (row && row.tenant.id !== requested.id) notFound();
  }

  const tenant = row?.tenant ?? requested ?? (await resolvePortalPageTenant(null));
  if (!tenant) notFound();
  const { branding } = getPortalContext(tenant);
  const tenantSlug = tenant.slug;
  const ticket = row && row.tenant.id === tenant.id ? row.ticket : null;

  return (
    <PortalShell tenantSlug={tenantSlug} branding={branding} narrow>
      <div className="mx-auto max-w-xl">
        <Card className="overflow-hidden">
          <div className="h-1 w-full bg-primary" aria-hidden />
          <CardContent className="p-7 sm:p-8">
            {!ticket ? (
              <div className="py-8 text-center">
                <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
                  <Star className="h-5 w-5" />
                </span>
                <h1 className="mt-4 text-xl font-semibold">Survey not found</h1>
                <p className="mt-2 text-sm text-muted-foreground">This feedback link is invalid or has expired.</p>
                <Button asChild variant="outline" size="sm" className="mt-5">
                  <Link href={portalHref("/portal", tenantSlug)}>Visit the help centre</Link>
                </Button>
              </div>
            ) : (
              <>
                <div className="mb-5 text-center">
                  <p className="text-xs font-semibold uppercase tracking-wide text-primary">{ticketNumber(ticket.number)}</p>
                  <h1 className="mt-1 text-xl font-bold tracking-tight">{ticket.subject}</h1>
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    Your feedback goes straight to the {branding.brandName} support team.
                  </p>
                </div>
                {ticket.satisfactionScore != null ? (
                  <div className="py-6 text-center">
                    <div className="flex justify-center gap-0.5" aria-label={`Rated ${ticket.satisfactionScore} out of 5`}>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <Star
                          key={n}
                          className={cn(
                            "h-7 w-7",
                            n <= (ticket.satisfactionScore ?? 0)
                              ? "fill-warning text-warning"
                              : "text-muted-foreground/30"
                          )}
                        />
                      ))}
                    </div>
                    <h2 className="mt-3 text-lg font-semibold">
                      You already rated this support {ticket.satisfactionScore}/5
                    </h2>
                    {ticket.csatComment && (
                      <p className="mt-1 text-sm italic text-muted-foreground">“{ticket.csatComment}”</p>
                    )}
                    <p className="mt-2 text-sm text-muted-foreground">Thanks again for your feedback!</p>
                    <Button asChild variant="outline" size="sm" className="mt-5">
                      <Link href={portalHref(ticket.portalToken ? `/portal/tickets/${ticket.id}?token=${encodeURIComponent(ticket.portalToken)}` : "/portal", tenantSlug)}>
                        {ticket.portalToken ? "Back to your request" : "Visit the help centre"}
                      </Link>
                    </Button>
                  </div>
                ) : (
                  <SurveyForm token={token} tenantSlug={tenantSlug} />
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </PortalShell>
  );
}
