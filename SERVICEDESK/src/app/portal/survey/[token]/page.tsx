import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import {
  Star,
} from "@phosphor-icons/react/ssr";
import { db } from "@/lib/db";
import { tickets, tenants } from "@/lib/db/schema";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PortalHero, PortalShell } from "@/components/portal-shell";
import { SurveyForm } from "@/components/survey-form";
import {
  getPortalContext,
  resolvePortalPageTenant,
  resolvePortalTenant,
} from "@/lib/portal";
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

  const tenant =
    row?.tenant ?? requested ?? (await resolvePortalPageTenant(null));
  if (!tenant) notFound();
  const { branding } = getPortalContext(tenant);
  const tenantSlug = tenant.slug;
  const ticket = row && row.tenant.id === tenant.id ? row.ticket : null;

  return (
    <PortalShell
      tenantSlug={tenantSlug}
      branding={branding}
      narrow
      hero={
        <PortalHero
          compact
          narrow
          eyebrow="Feedback"
          title={
            ticket ? (
              <>
                How did we do on your{" "}
                <em className="italic" style={{ color: "#A9C3D6" }}>
                  recent request?
                </em>
              </>
            ) : (
              <>
                Share your{" "}
                <em className="italic" style={{ color: "#A9C3D6" }}>
                  feedback.
                </em>
              </>
            )
          }
          description={
            ticket
              ? `Your feedback goes straight to the ${branding.brandName} support team.`
              : undefined
          }
          meta={
            ticket ? (
              <span className="inline-flex items-center gap-2">
                <Star
                  className="h-3.5 w-3.5"
                  style={{ color: "#A9C3D6" }}
                />
                {ticketNumber(ticket.number)} · {ticket.subject}
              </span>
            ) : undefined
          }
        />
      }
    >
      <div className="mx-auto max-w-xl">
        <Card className="relative overflow-hidden rounded-2xl border-border/70 shadow-sm">
          <div
            className="pointer-events-none absolute inset-x-12 top-0 h-px bg-gradient-to-r from-transparent via-primary/45 to-transparent"
            aria-hidden="true"
          />
          <CardContent className="p-7 sm:p-10">
            {!ticket ? (
              <div className="py-8 text-center">
                <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-primary/20 bg-primary/[0.05] text-primary">
                  <Star className="h-5 w-5" />
                </span>
                <h2 className="font-display mt-4 text-[1.5rem] tracking-tight">
                  Survey not found
                </h2>
                <p className="mt-2 text-sm text-muted-foreground">
                  This feedback link is invalid or has expired.
                </p>
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="mt-5 rounded-full"
                >
                  <Link href={portalHref("/portal", tenantSlug)}>
                    Visit the help centre
                  </Link>
                </Button>
              </div>
            ) : (
              <>
                {ticket.satisfactionScore != null ? (
                  <div className="py-6 text-center">
                    <div
                      className="flex justify-center gap-1"
                      aria-label={`Rated ${ticket.satisfactionScore} out of 5`}
                    >
                      {[1, 2, 3, 4, 5].map((n) => (
                        <Star
                          key={n}
                          className={cn(
                            "h-8 w-8",
                            n <= (ticket.satisfactionScore ?? 0)
                              ? "fill-warning text-warning"
                              : "text-muted-foreground/30",
                          )}
                        />
                      ))}
                    </div>
                    <h2 className="mt-4 text-lg font-semibold tracking-tight">
                      You already rated this support {ticket.satisfactionScore}
                      /5
                    </h2>
                    {ticket.csatComment && (
                      <p className="mx-auto mt-2 max-w-sm rounded-xl border border-border/60 bg-muted/30 px-3.5 py-2.5 text-sm italic text-muted-foreground">
                        “{ticket.csatComment}”
                      </p>
                    )}
                    <p className="mt-3 text-sm text-muted-foreground">
                      Thanks again for your feedback!
                    </p>
                    <Button
                      asChild
                      variant="outline"
                      size="sm"
                      className="mt-5 rounded-lg"
                    >
                      <Link
                        href={portalHref(
                          ticket.portalToken
                            ? `/portal/tickets/${ticket.id}?token=${encodeURIComponent(ticket.portalToken)}`
                            : "/portal",
                          tenantSlug,
                        )}
                      >
                        {ticket.portalToken
                          ? "Back to your request"
                          : "Visit the help centre"}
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
