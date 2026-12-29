import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowRight,
  BookOpen,
  Lifebuoy,
  ChatText,
  Path,
  ShieldCheck,
} from "@phosphor-icons/react/ssr";
import { Button } from "@/components/ui/button";
import { PortalHero, PortalShell } from "@/components/portal-shell";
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
      hero={
        <PortalHero
          eyebrow="Services"
          title={
            <>
              Find the right place{" "}
              <em className="italic" style={{ color: "#A9C3D6" }}>
                to start.
              </em>
            </>
          }
          description="Choose a service to start a request. It goes to the team that owns it from the first message."
          actions={
            <>
              <Button
                asChild
                className="h-12 rounded-full px-7 text-sm font-semibold shadow-lg shadow-black/25 hover:brightness-105"
                style={{ backgroundColor: "#315D79", color: "#FFFFFF" }}
              >
                <Link href={portalHref("/portal#request", tenantSlug)}>
                  <ChatText className="h-4 w-4" /> Submit a request
                </Link>
              </Button>
              <Link
                href={portalHref("/portal/kb", tenantSlug)}
                className="inline-flex h-12 items-center justify-center gap-2 rounded-full border border-white/15 px-7 text-sm font-medium text-[#E9EDF1] transition-colors hover:border-white/30 hover:bg-white/[0.05]"
              >
                <BookOpen className="h-4 w-4" /> Browse the{" "}
                {terminology.kbLabel.toLowerCase()}
              </Link>
            </>
          }
          meta={
            <span className="inline-flex items-center gap-2">
              <Lifebuoy
                className="h-3.5 w-3.5"
                style={{ color: "#A9C3D6" }}
              />
              {rows.length} service{rows.length === 1 ? "" : "s"} ready to
              help
            </span>
          }
        />
      }
    >
      {rows.length === 0 ? (
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-border/80 bg-card px-6 py-14 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full border border-primary/20 bg-primary/[0.05] text-primary">
            <Lifebuoy className="h-5 w-5" />
          </span>
          <h2 className="font-display mt-5 text-[1.5rem] tracking-tight">
            No services published yet
          </h2>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
            You can still submit a general request and our support team will
            route it for you.
          </p>
          <Button asChild className="mt-5 h-10 rounded-full px-5">
            <Link href={portalHref("/portal#request", tenantSlug)}>
              <ChatText className="h-3.5 w-3.5" /> Submit a general
              request
            </Link>
          </Button>
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((service, index) => (
            <article
              key={service.id}
              className="group flex flex-col rounded-xl border border-border/70 bg-card p-6 transition-all duration-300 hover:-translate-y-0.5 hover:border-primary/35 hover:shadow-md"
            >
              <div className="mb-5 flex items-center justify-between">
                <span className="flex h-10 w-10 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors group-hover:border-primary/30 group-hover:text-primary">
                  <Lifebuoy className="h-4 w-4" />
                </span>
                <span className="font-display text-sm italic text-muted-foreground/70">
                  {String(index + 1).padStart(2, "0")}
                </span>
              </div>
              <h2 className="font-display text-[1.3rem] leading-snug tracking-tight">
                {service.name}
              </h2>
              <p className="mt-2 flex-1 text-[13.5px] leading-relaxed text-muted-foreground">
                {service.description ||
                  "Start a request and our team will take it from here."}
              </p>
              <Link
                href={portalHref(
                  `/portal?service=${encodeURIComponent(service.slug)}#request`,
                  tenantSlug,
                )}
                className="mt-6 inline-flex items-center justify-between gap-2 border-t border-border/70 pt-4 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary"
              >
                Request this service
                <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
              </Link>
            </article>
          ))}
        </div>
      )}

      <section className="mt-16">
        <div className="border-b border-border/70 pb-5">
          <p className="flex items-center gap-3 text-[10.5px] font-medium uppercase tracking-[0.28em] text-muted-foreground">
            <span className="h-px w-6 bg-primary/50" aria-hidden="true" />
            How it works
          </p>
          <h2 className="font-display mt-4 text-[1.9rem] leading-tight tracking-tight">
            From request to resolution.
          </h2>
        </div>
        <div className="mt-7 grid gap-8 sm:grid-cols-3">
          {[
            {
              icon: ChatText,
              title: "Tell us what you need",
              body: "Choose a service, answer a few details and attach any helpful files.",
            },
            {
              icon: Path,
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
              <div key={step.title}>
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-full border border-primary/20 bg-primary/[0.05] text-primary">
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="font-display text-lg italic text-muted-foreground/60">
                    0{i + 1}
                  </span>
                </div>
                <h3 className="font-display mt-4 text-[1.2rem] leading-snug tracking-tight">
                  {step.title}
                </h3>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">
                  {step.body}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      <div className="mt-14 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/70 bg-muted/25 px-6 py-5">
        <span className="text-sm text-muted-foreground">
          Looking for an answer instead of opening a request?
        </span>
        <Link
          href={portalHref("/portal/kb", tenantSlug)}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-primary underline-offset-4 hover:underline"
        >
          <BookOpen className="h-3.5 w-3.5" /> Browse the{" "}
          {terminology.kbLabel.toLowerCase()}
        </Link>
      </div>
    </PortalShell>
  );
}
