import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowRight,
  BookOpen,
  LifeBuoy,
  MessageSquareText,
  Route,
  ShieldCheck,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PortalShell } from "@/components/portal-shell";
import { getPortalContext, resolvePortalPageTenant } from "@/lib/portal";
import { portalHref } from "@/lib/portal-shared";
import { listPortalServices } from "@/lib/portal-data";

export const dynamic = "force-dynamic";

export default async function PortalServicesPage({
  searchParams,
}: {
  searchParams: Promise<{ tenant?: string }>;
}) {
  const { tenant: tenantRef } = await searchParams;
  const tenant = await resolvePortalPageTenant(tenantRef);
  if (!tenant) notFound();
  const { branding, terminology } = getPortalContext(tenant);
  const tenantSlug = tenant.slug;
  const rows = await listPortalServices(tenant.id);

  return (
    <PortalShell
      tenantSlug={tenantSlug}
      branding={branding}
      active="services"
      terminology={terminology}
    >
      <section className="mb-8">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
          Services
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
          Choose a service to start a request. It goes to the team that owns it
          from the first message.
        </p>
      </section>

      {rows.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center px-6 py-12 text-center">
            <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <LifeBuoy className="h-5 w-5" />
            </span>
            <h2 className="mt-4 font-semibold tracking-tight">
              No services published yet
            </h2>
            <p className="mt-1 max-w-md text-sm text-muted-foreground">
              You can still submit a general request and our support team will
              route it for you.
            </p>
            <Button asChild size="sm" className="mt-4">
              <Link href={portalHref("/portal#request", tenantSlug)}>
                <MessageSquareText className="h-3.5 w-3.5" /> Submit a general
                request
              </Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((service, index) => (
            <Card
              key={service.id}
              className="flex flex-col transition-colors hover:border-primary/40"
            >
              <CardContent className="flex flex-1 flex-col p-6">
                <div className="mb-4 flex items-center justify-between">
                  <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <LifeBuoy className="h-4 w-4" />
                  </span>
                  <span className="font-mono text-[11px] font-medium text-muted-foreground/60">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                </div>
                <h2 className="text-base font-semibold tracking-tight">
                  {service.name}
                </h2>
                <p className="mt-1.5 flex-1 text-sm leading-relaxed text-muted-foreground">
                  {service.description ||
                    "Start a request and our team will take it from here."}
                </p>
                <Button
                  asChild
                  variant="outline"
                  size="sm"
                  className="mt-5 h-9 w-full justify-between rounded-lg group-hover:border-primary/40 group-hover:bg-primary/[0.06] group-hover:text-primary"
                >
                  <Link
                    href={portalHref(
                      `/portal?service=${encodeURIComponent(service.slug)}#request`,
                      tenantSlug,
                    )}
                  >
                    Request this service{" "}
                    <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <section className="mt-12">
        <h2 className="text-center text-lg font-semibold tracking-tight">
          How it works
        </h2>
        <div className="mt-5 grid gap-4 sm:grid-cols-3">
          {[
            {
              icon: MessageSquareText,
              title: "Tell us what you need",
              body: "Choose a service, answer a few details and attach any helpful files.",
            },
            {
              icon: Route,
              title: "We route your request",
              body: "Your ticket goes straight to the team that owns the service, with a private tracking link.",
            },
            {
              icon: ShieldCheck,
              title: "Follow every update",
              body: "Reply in the portal, track progress and rate the support you received.",
            },
          ].map((step, i) => {
            const Icon = step.icon;
            return (
              <div
                key={step.title}
                className="rounded-xl border border-border/70 bg-card p-5 text-center"
              >
                <span className="mx-auto flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Icon className="h-4 w-4" />
                </span>
                <p className="mt-3 text-xs font-medium text-muted-foreground">
                  Step {i + 1}
                </p>
                <h3 className="mt-1 text-sm font-semibold tracking-tight">
                  {step.title}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  {step.body}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      <div className="mt-10 flex flex-wrap items-center justify-center gap-3 rounded-xl border border-border/70 bg-card px-4 py-4 text-sm">
        <span className="text-muted-foreground">
          Looking for an answer instead?
        </span>
        <Button asChild variant="link" className="h-auto p-0">
          <Link href={portalHref("/portal/kb", tenantSlug)}>
            <BookOpen className="h-3.5 w-3.5" /> Browse the{" "}
            {terminology.kbLabel.toLowerCase()}
          </Link>
        </Button>
      </div>
    </PortalShell>
  );
}
