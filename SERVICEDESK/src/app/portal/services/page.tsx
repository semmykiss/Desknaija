import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, BookOpen, LifeBuoy, MessageSquareText, Route, ShieldCheck } from "lucide-react";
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
  const { branding } = getPortalContext(tenant);
  const tenantSlug = tenant.slug;
  const rows = await listPortalServices(tenant.id);

  return (
    <PortalShell tenantSlug={tenantSlug} branding={branding} active="services">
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
        <div className="relative max-w-2xl px-6 py-11 sm:px-10">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold tracking-tight ring-1 ring-inset ring-white/25 backdrop-blur-sm">
            <LifeBuoy className="h-3 w-3" /> Service catalogue
          </span>
          <h1 className="mt-3.5 text-2xl font-bold tracking-tight text-white sm:text-3xl">What can we help with?</h1>
          <p className="mt-2 text-sm leading-relaxed text-white/85">
            Choose a service to start a request. It lands with the right team from the very first message.
          </p>
        </div>
      </section>

      {rows.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center px-6 py-12 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-primary/15 to-primary/5 text-primary ring-1 ring-inset ring-primary/20">
              <LifeBuoy className="h-5 w-5" />
            </span>
            <h2 className="mt-4 font-semibold tracking-tight">No services published yet</h2>
            <p className="mt-1 max-w-md text-sm text-muted-foreground">
              You can still submit a general request and our support team will route it for you.
            </p>
            <Button asChild variant="brand" size="sm" className="mt-4 rounded-lg">
              <Link href={portalHref("/portal#request", tenantSlug)}>
                <MessageSquareText className="h-3.5 w-3.5" /> Submit a general request
              </Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((service, index) => (
            <Card
              key={service.id}
              className="group flex flex-col transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/35 hover:shadow-[var(--shadow-md)]"
            >
              <CardContent className="flex flex-1 flex-col p-6">
                <div className="mb-4 flex items-center justify-between">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-primary/15 to-primary/5 text-primary ring-1 ring-inset ring-primary/20 transition-transform duration-200 group-hover:scale-105">
                    <LifeBuoy className="h-4.5 w-4.5" />
                  </span>
                  <span className="font-mono text-[11px] font-medium text-muted-foreground/60">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                </div>
                <h2 className="text-base font-semibold tracking-tight">{service.name}</h2>
                <p className="mt-1.5 flex-1 text-sm leading-relaxed text-muted-foreground">
                  {service.description || "Start a request and our team will take it from here."}
                </p>
                <Button asChild variant="outline" size="sm" className="mt-5 h-9 w-full justify-between rounded-lg group-hover:border-primary/40 group-hover:bg-primary/[0.06] group-hover:text-primary">
                  <Link href={portalHref(`/portal?service=${encodeURIComponent(service.slug)}#request`, tenantSlug)}>
                    Request this service <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <section className="mt-12">
        <p className="text-center text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">How it works</p>
        <div className="relative mt-5 grid gap-4 sm:grid-cols-3">
          <div aria-hidden className="absolute left-[16%] right-[16%] top-7 hidden border-t-2 border-dashed border-border/80 sm:block" />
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
              <div key={step.title} className="relative rounded-2xl border border-border/60 bg-card p-5 text-center shadow-[var(--shadow-xs)]">
                <span className="relative mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-primary to-primary-strong text-[hsl(var(--brand-ink,var(--primary-foreground)))] shadow-[0_4px_12px_-4px_hsl(var(--primary)/0.6)] ring-4 ring-background">
                  <Icon className="h-4 w-4" />
                </span>
                <p className="mt-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  Step {i + 1}
                </p>
                <h3 className="mt-1 text-sm font-semibold tracking-tight">{step.title}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{step.body}</p>
              </div>
            );
          })}
        </div>
      </section>

      <div className="mt-10 flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-border/60 bg-card/70 px-4 py-4 text-sm shadow-xs">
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
