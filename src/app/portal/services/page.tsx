import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, BookOpen, LifeBuoy, MessageSquareText, Route, ShieldCheck } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
  const { branding } = getPortalContext(tenant);
  const tenantSlug = tenant.slug;
  const rows = await listPortalServices(tenant.id);

  return (
    <PortalShell tenantSlug={tenantSlug} branding={branding} active="services">
      <section className="relative mb-8 overflow-hidden rounded-3xl border border-border/70 bg-card px-6 py-9 shadow-[var(--shadow-sm)] sm:px-10">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-primary/15 blur-3xl"
        />
        <div className="relative max-w-2xl">
          <Badge variant="info" className="mb-3 gap-1.5">
            <LifeBuoy className="h-3 w-3" /> Service catalogue
          </Badge>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">What can we help with?</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            Choose a service to start a request. It lands with the right team from the very first message.
          </p>
        </div>
      </section>

      {rows.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center px-6 py-12 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <LifeBuoy className="h-5 w-5" />
            </span>
            <h2 className="mt-4 font-semibold">No services published yet</h2>
            <p className="mt-1 max-w-md text-sm text-muted-foreground">
              You can still submit a general request and our support team will route it for you.
            </p>
            <Button asChild variant="brand" size="sm" className="mt-4">
              <Link href={portalHref("/portal#request", tenantSlug)}>
                <MessageSquareText className="h-3.5 w-3.5" /> Submit a general request
              </Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((service, index) => (
            <Card key={service.id} className="group flex flex-col transition-all hover:-translate-y-0.5 hover:border-primary/35 hover:shadow-[var(--shadow-md)]">
              <CardContent className="flex flex-1 flex-col p-6">
                <div className="mb-4 flex items-center justify-between">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <LifeBuoy className="h-4 w-4" />
                  </span>
                  <span className="font-mono text-[11px] text-muted-foreground/70">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                </div>
                <h2 className="text-base font-semibold tracking-tight">{service.name}</h2>
                <p className="mt-1.5 flex-1 text-sm leading-relaxed text-muted-foreground">
                  {service.description || "Start a request and our team will take it from here."}
                </p>
                <Button asChild variant="outline" size="sm" className="mt-5 w-full justify-between group-hover:border-primary/40">
                  <Link href={portalHref(`/portal?service=${encodeURIComponent(service.slug)}#request`, tenantSlug)}>
                    Request this service <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <section className="mt-10 grid gap-4 sm:grid-cols-3">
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
            <div key={step.title} className="rounded-2xl border border-border/60 bg-card/60 p-5">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Step {i + 1}
                </span>
              </div>
              <h3 className="mt-3 text-sm font-semibold">{step.title}</h3>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{step.body}</p>
            </div>
          );
        })}
      </section>

      <div className="mt-8 flex flex-wrap items-center justify-center gap-3 text-sm">
        <span className="text-muted-foreground">Looking for an answer instead?</span>
        <Button asChild variant="link" className="h-auto p-0">
          <Link href={portalHref("/portal/kb", tenantSlug)}>
            <BookOpen className="h-3.5 w-3.5" /> Browse the knowledge base
          </Link>
        </Button>
      </div>
    </PortalShell>
  );
}
