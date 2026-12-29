import * as React from "react";
import Link from "next/link";
import {
  BookOpen,
  House,
  Lifebuoy,
  Envelope,
  ShieldCheck,
} from "@phosphor-icons/react/ssr";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  portalAccentStyle,
  portalHref,
  type PortalBranding,
} from "@/lib/portal-shared";
import { ThemeToggle } from "@/components/theme-toggle";
import { DEFAULT_TERMINOLOGY, type Terminology } from "@/lib/terminology";

type PortalNavKey = "home" | "services" | "kb";

const BRASS = "#315D79";
const BRASS_LIGHT = "#A9C3D6";
const IVORY = "#E9EDF1";

/**
 * Corporate-blue hero band shared by portal pages, matching the public
 * landing and sign-in pages.
 */
export function PortalHero({
  eyebrow,
  title,
  description,
  actions,
  meta,
  compact = false,
  narrow = false,
  children,
}: {
  eyebrow?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  meta?: React.ReactNode;
  compact?: boolean;
  narrow?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <section
      className="relative overflow-hidden text-[#E9EDF1]"
      style={{ backgroundColor: "#202B36" }}
    >
      <div
        className="pointer-events-none absolute -left-40 -top-48 h-[560px] w-[560px] rounded-full bg-[#1E40AF]/45 blur-[140px]"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute -bottom-56 right-10 h-[460px] w-[460px] rounded-full blur-[130px]"
        style={{ backgroundColor: `${BRASS}12` }}
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute inset-y-0 left-[8%] w-px bg-gradient-to-b from-transparent via-white/[0.06] to-transparent"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute inset-y-0 right-[8%] w-px bg-gradient-to-b from-transparent via-white/[0.06] to-transparent"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute inset-0 bg-gradient-to-br from-transparent via-transparent to-black/30"
        aria-hidden="true"
      />

      <div
        className={cn(
          "relative mx-auto w-full px-5 sm:px-8",
          narrow ? "max-w-3xl" : "max-w-6xl",
          compact ? "py-11 sm:py-14" : "py-16 sm:py-20",
        )}
      >
        {eyebrow && (
          <p
            className="flex items-center gap-3 text-[10.5px] font-medium uppercase tracking-[0.3em]"
            style={{ color: BRASS_LIGHT }}
          >
            <span
              className="h-px w-7 shrink-0"
              style={{ backgroundColor: `${BRASS}99` }}
              aria-hidden="true"
            />
            {eyebrow}
          </p>
        )}
        <h1
          className={cn(
            "font-display max-w-3xl font-normal tracking-[-0.01em]",
            compact
              ? "mt-4 text-[1.9rem] leading-[1.15] sm:text-[2.4rem]"
              : "mt-6 text-[2.25rem] leading-[1.1] sm:text-[3rem]",
            eyebrow && "mt-5",
          )}
          style={{ color: IVORY }}
        >
          {title}
        </h1>
        {description && (
          <p className="mt-5 max-w-2xl text-[15px] leading-[1.8] text-[#A9C3D6]">
            {description}
          </p>
        )}
        {children}
        {actions && (
          <div className="mt-8 flex flex-wrap items-center gap-3">
            {actions}
          </div>
        )}
        {meta && (
          <div className="mt-7 flex flex-wrap items-center gap-x-7 gap-y-2.5 text-xs text-[#A9C3D6]">
            {meta}
          </div>
        )}
      </div>
    </section>
  );
}

/** Brand mark used in the header and footer (logo when set, initials otherwise). */
function BrandMark({
  branding,
  size = "md",
}: {
  branding: PortalBranding;
  size?: "md" | "sm";
}) {
  const box =
    size === "sm"
      ? "h-8 w-8 text-[11px]"
      : "h-10 w-10 text-[13px]";
  if (branding.logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={branding.logoUrl}
        alt={`${branding.brandName} logo`}
        className={cn(
          box,
          "shrink-0 rounded-full border border-border/70 bg-card object-cover",
        )}
      />
    );
  }
  return (
    <span
      className={cn(
        box,
        "flex shrink-0 items-center justify-center rounded-full border border-primary/25 bg-primary/[0.06] font-semibold tracking-tight text-primary",
      )}
    >
      {branding.initial}
    </span>
  );
}

/**
 * Branded customer-facing shell shared by every public portal page. Applies
 * the workspace accent colour to the design-system tokens for its subtree,
 * renders the brand mark/name, public navigation and support footer.
 */
export function PortalShell({
  tenantSlug,
  branding,
  active,
  narrow,
  terminology,
  hero,
  children,
}: {
  tenantSlug: string;
  branding: PortalBranding;
  active?: PortalNavKey;
  narrow?: boolean;
  terminology?: Terminology;
  hero?: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = terminology ?? DEFAULT_TERMINOLOGY;
  const container = narrow ? "max-w-3xl" : "max-w-6xl";
  const nav: Array<{
    key: PortalNavKey;
    label: string;
    href: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      key: "home",
      label:
        t.ticketSingular === "Ticket"
          ? "Help centre"
          : `${t.ticketSingular} help`,
      href: portalHref("/portal", tenantSlug),
      icon: House,
    },
    {
      key: "services",
      label: "Services",
      href: portalHref("/portal/services", tenantSlug),
      icon: Lifebuoy,
    },
    {
      key: "kb",
      label: t.kbLabel,
      href: portalHref("/portal/kb", tenantSlug),
      icon: BookOpen,
    },
  ];
  const year = new Date().getFullYear();

  return (
    <div
      style={portalAccentStyle(branding.accentColor) as React.CSSProperties}
      className="flex min-h-screen flex-col bg-background"
    >
      <header className="sticky top-0 z-30 border-b border-border/70 bg-background/85 backdrop-blur-xl">
        <div
          className={cn(
            "mx-auto flex h-[72px] w-full items-center gap-3 px-5 sm:px-8",
            container,
          )}
        >
          <Link
            href={portalHref("/portal", tenantSlug)}
            className="group flex min-w-0 items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <BrandMark branding={branding} />
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-semibold leading-tight tracking-tight transition-colors group-hover:text-primary">
                {branding.brandName}
              </span>
              <span className="mt-1 hidden truncate text-[9.5px] font-medium uppercase tracking-[0.22em] text-muted-foreground sm:block">
                {branding.tagline || "Customer support"}
              </span>
            </span>
          </Link>

          <nav
            className="ml-auto hidden items-center gap-1 md:flex"
            aria-label="Portal navigation"
          >
            {nav.map((item) => {
              const isActive = active === item.key;
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "relative rounded-md px-3 py-2 text-[13px] font-medium transition-colors",
                    isActive
                      ? "text-primary after:absolute after:inset-x-3 after:-bottom-[13px] after:h-px after:bg-primary"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="ml-auto flex shrink-0 items-center gap-2 md:ml-3">
            {branding.supportEmail && (
              <a
                href={`mailto:${branding.supportEmail}`}
                className="hidden max-w-[220px] items-center gap-1.5 truncate rounded-full border border-border/70 px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:border-primary/35 hover:text-primary lg:inline-flex"
              >
                <Envelope className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{branding.supportEmail}</span>
              </a>
            )}
            <ThemeToggle />
            <Button
              variant="outline"
              size="sm"
              asChild
              className="h-9 rounded-full border-border/80 px-4 text-xs font-medium"
            >
              <Link href="/login">Agent sign in</Link>
            </Button>
          </div>
        </div>

        <nav
          className={cn(
            "mx-auto flex w-full items-center gap-5 overflow-x-auto border-t border-border/50 px-5 py-2.5 sm:px-8 md:hidden",
            container,
          )}
          aria-label="Portal navigation"
        >
          {nav.map((item) => {
            const isActive = active === item.key;
            return (
              <Link
                key={item.key}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "flex shrink-0 items-center gap-1.5 text-xs font-medium",
                  isActive ? "text-primary" : "text-muted-foreground",
                )}
              >
                <item.icon className="h-3.5 w-3.5" />
                {item.label}
              </Link>
            );
          })}
        </nav>
      </header>

      {hero}

      <main
        className={cn(
          "mx-auto w-full flex-1 px-5 py-10 sm:px-8 sm:py-14",
          container,
        )}
      >
        {children}
      </main>

      <footer className="mt-auto border-t border-border/70 bg-card">
        <div className={cn("mx-auto w-full px-5 pb-8 pt-12 sm:px-8", container)}>
          <div className="grid gap-10 sm:grid-cols-[1.5fr_1fr_1fr]">
              <div>
                <div className="flex items-center gap-3">
                  <BrandMark branding={branding} size="sm" />
                  <span className="text-[15px] font-semibold tracking-tight">
                    {branding.brandName}
                  </span>
                </div>
                <p className="mt-3.5 max-w-xs text-[13px] leading-relaxed text-muted-foreground">
                  {branding.tagline ||
                    "Submit a request, track its progress and find answers in one place."}
                </p>
                {branding.supportEmail && (
                  <a
                    href={`mailto:${branding.supportEmail}`}
                    className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-primary underline-offset-4 hover:underline"
                  >
                    <Envelope className="h-3.5 w-3.5" /> {branding.supportEmail}
                  </a>
                )}
              </div>

              <nav aria-label="Footer navigation">
                <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-muted-foreground">
                  Explore
                </p>
                <ul className="mt-4 space-y-2.5 text-[13px]">
                  {nav.map((item) => (
                    <li key={item.key}>
                      <Link
                        href={item.href}
                        className="text-muted-foreground transition-colors hover:text-foreground"
                      >
                        {item.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>

              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-muted-foreground">
                  Support
                </p>
                <ul className="mt-4 space-y-2.5 text-[13px]">
                  <li>
                    <Link
                      href="/login"
                      className="text-muted-foreground transition-colors hover:text-foreground"
                    >
                      Agent sign in
                    </Link>
                  </li>
                  <li className="flex items-start gap-2 text-muted-foreground">
                    <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                    <span>Private, token-gated ticket links</span>
                  </li>
                </ul>
              </div>
            </div>

          <div className="mt-10 flex flex-col gap-2 border-t border-border/70 pt-6 text-[10.5px] font-medium uppercase tracking-[0.16em] text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
            <p>
              &copy; {year} {branding.brandName}. All rights reserved.
            </p>
            <p className="flex items-center gap-1.5">
              <Lifebuoy className="h-3.5 w-3.5" /> Powered by DeskNaija
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
