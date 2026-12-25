import * as React from "react";
import Link from "next/link";
import { BookOpen, Home, LifeBuoy, Mail, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  portalAccentStyle,
  portalHref,
  type PortalBranding,
} from "@/lib/portal-shared";
import { DEFAULT_TERMINOLOGY, type Terminology } from "@/lib/terminology";

type PortalNavKey = "home" | "services" | "kb";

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
      ? "h-7 w-7 rounded-lg text-[11px]"
      : "h-9 w-9 rounded-md text-sm";
  if (branding.logoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={branding.logoUrl}
        alt={`${branding.brandName} logo`}
        className={cn(
          box,
          "shrink-0 border border-border/70 bg-card object-cover",
        )}
      />
    );
  }
  return (
    <span
      className={cn(
        box,
        "flex shrink-0 items-center justify-center bg-primary font-bold text-primary-foreground",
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
  children,
}: {
  tenantSlug: string;
  branding: PortalBranding;
  active?: PortalNavKey;
  narrow?: boolean;
  terminology?: Terminology;
  children: React.ReactNode;
}) {
  const t = terminology ?? DEFAULT_TERMINOLOGY;
  const container = narrow ? "max-w-3xl" : "max-w-5xl";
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
      icon: Home,
    },
    {
      key: "services",
      label: "Services",
      href: portalHref("/portal/services", tenantSlug),
      icon: LifeBuoy,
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
      className="flex min-h-screen flex-col bg-muted/20"
    >
      <header className="sticky top-0 z-30 border-b border-border bg-card">
        <div
          className={cn(
            "mx-auto flex h-[68px] w-full items-center gap-3 px-4 sm:px-6",
            container,
          )}
        >
          <Link
            href={portalHref("/portal", tenantSlug)}
            className="group flex min-w-0 items-center gap-3"
          >
            <BrandMark branding={branding} />
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-bold leading-tight tracking-tight transition-colors group-hover:text-primary">
                {branding.brandName}
              </span>
              <span className="hidden truncate text-[11px] text-muted-foreground sm:block">
                {branding.tagline || "Customer support portal"}
              </span>
            </span>
          </Link>

          <nav
            className="ml-auto hidden items-center gap-1 md:flex"
            aria-label="Portal navigation"
          >
            {nav.map((item) => {
              const Icon = item.icon;
              const isActive = active === item.key;
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-medium transition-all",
                    isActive
                      ? "bg-primary/10 text-primary ring-1 ring-inset ring-primary/20"
                      : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="ml-auto flex shrink-0 items-center gap-2 md:ml-2">
            {branding.supportEmail && (
              <a
                href={`mailto:${branding.supportEmail}`}
                className="hidden max-w-[220px] items-center gap-1.5 truncate rounded border border-border/70 bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/35 hover:text-primary lg:inline-flex"
              >
                <Mail className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{branding.supportEmail}</span>
              </a>
            )}
            <Button variant="ghost" size="sm" asChild className="rounded-full">
              <Link href="/login">Agent sign in</Link>
            </Button>
          </div>
        </div>

        <nav
          className={cn(
            "mx-auto flex w-full items-center gap-1 overflow-x-auto border-t border-border/50 px-4 py-1.5 sm:px-6 md:hidden",
            container,
          )}
          aria-label="Portal navigation"
        >
          {nav.map((item) => {
            const Icon = item.icon;
            const isActive = active === item.key;
            return (
              <Link
                key={item.key}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium",
                  isActive
                    ? "bg-primary/10 text-primary"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </Link>
            );
          })}
        </nav>
      </header>

      <main
        className={cn(
          "mx-auto w-full flex-1 px-4 py-8 sm:px-6 sm:py-12",
          container,
        )}
      >
        {children}
      </main>

      <footer className="border-t border-border/60 bg-card">
        <div
          className={cn("mx-auto w-full px-4 pb-8 pt-10 sm:px-6", container)}
        >
          <div className="grid gap-8 sm:grid-cols-[1.5fr_1fr_1fr]">
            <div>
              <div className="flex items-center gap-2.5">
                <BrandMark branding={branding} size="sm" />
                <span className="text-sm font-bold tracking-tight">
                  {branding.brandName}
                </span>
              </div>
              <p className="mt-2.5 max-w-xs text-xs leading-relaxed text-muted-foreground">
                {branding.tagline ||
                  "Submit a request, track its progress and find answers in one place."}
              </p>
              {branding.supportEmail && (
                <a
                  href={`mailto:${branding.supportEmail}`}
                  className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
                >
                  <Mail className="h-3.5 w-3.5" /> {branding.supportEmail}
                </a>
              )}
            </div>

            <nav aria-label="Footer navigation">
              <p className="text-xs font-semibold text-foreground">Explore</p>
              <ul className="mt-3 space-y-2 text-sm">
                {nav.map((item) => (
                  <li key={item.key}>
                    <Link
                      href={item.href}
                      className="text-muted-foreground transition-colors hover:text-primary"
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>

            <div>
              <p className="text-xs font-semibold text-foreground">Support</p>
              <ul className="mt-3 space-y-2 text-sm">
                <li>
                  <Link
                    href="/login"
                    className="text-muted-foreground transition-colors hover:text-primary"
                  >
                    Agent sign in
                  </Link>
                </li>
                <li className="flex items-center gap-1.5 text-muted-foreground">
                  <ShieldCheck className="h-3.5 w-3.5 text-primary" /> Private,
                  token-gated ticket links
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-8 flex flex-col gap-2 border-t border-border/70 pt-5 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
            <p>
              © {year} {branding.brandName}. All rights reserved.
            </p>
            <p className="flex items-center gap-1.5">
              <LifeBuoy className="h-3.5 w-3.5" /> Powered by DeskNaija
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
