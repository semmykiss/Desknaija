import * as React from "react";
import Link from "next/link";
import { BookOpen, Home, LifeBuoy, Mail, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { portalAccentStyle, portalHref, type PortalBranding } from "@/lib/portal-shared";

type PortalNavKey = "home" | "services" | "kb";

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
  children,
}: {
  tenantSlug: string;
  branding: PortalBranding;
  active?: PortalNavKey;
  narrow?: boolean;
  children: React.ReactNode;
}) {
  const container = narrow ? "max-w-3xl" : "max-w-5xl";
  const nav: Array<{ key: PortalNavKey; label: string; href: string; icon: React.ComponentType<{ className?: string }> }> = [
    { key: "home", label: "Help centre", href: portalHref("/portal", tenantSlug), icon: Home },
    { key: "services", label: "Services", href: portalHref("/portal/services", tenantSlug), icon: LifeBuoy },
    { key: "kb", label: "Knowledge base", href: portalHref("/portal/kb", tenantSlug), icon: BookOpen },
  ];
  const year = new Date().getFullYear();

  return (
    <div
      style={portalAccentStyle(branding.accentColor) as React.CSSProperties}
      className="flex min-h-screen flex-col bg-muted/30"
    >
      <header className="sticky top-0 z-30 border-b bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/85">
        <div className={cn("mx-auto flex h-16 w-full items-center gap-3 px-4 sm:px-6", container)}>
          <Link href={portalHref("/portal", tenantSlug)} className="group flex min-w-0 items-center gap-2.5">
            {branding.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={branding.logoUrl}
                alt={`${branding.brandName} logo`}
                className="h-9 w-9 shrink-0 rounded-[10px] border bg-card object-cover shadow-xs"
              />
            ) : (
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-primary text-sm font-bold text-primary-foreground shadow-[0_4px_12px_-4px_hsl(var(--primary)/0.6)]">
                {branding.initial}
              </span>
            )}
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold leading-tight sm:text-base">{branding.brandName}</span>
              <span className="hidden truncate text-[11px] text-muted-foreground sm:block">
                {branding.tagline || "Customer support portal"}
              </span>
            </span>
          </Link>

          <nav className="ml-auto hidden items-center gap-1 md:flex" aria-label="Portal navigation">
            {nav.map((item) => {
              const Icon = item.icon;
              const isActive = active === item.key;
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                    isActive
                      ? "bg-primary/10 text-primary"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground"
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
                className="hidden items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground lg:flex"
              >
                <Mail className="h-3.5 w-3.5" />
                {branding.supportEmail}
              </a>
            )}
            <Button variant="ghost" size="sm" asChild>
              <Link href="/login">Agent sign in</Link>
            </Button>
          </div>
        </div>

        <nav
          className={cn("mx-auto flex w-full items-center gap-1 overflow-x-auto border-t px-4 py-1.5 sm:px-6 md:hidden", container)}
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
                  "flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium",
                  isActive ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </Link>
            );
          })}
        </nav>
      </header>

      <main className={cn("mx-auto w-full flex-1 px-4 py-8 sm:px-6 sm:py-10", container)}>{children}</main>

      <footer className="border-t bg-card">
        <div
          className={cn(
            "mx-auto flex w-full flex-col gap-3 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6",
            container
          )}
        >
          <p className="flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5" />
            © {year} {branding.brandName}. Customer support portal.
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            {branding.supportEmail && (
              <a href={`mailto:${branding.supportEmail}`} className="inline-flex items-center gap-1 hover:text-foreground">
                <Mail className="h-3.5 w-3.5" /> {branding.supportEmail}
              </a>
            )}
            <Link href={portalHref("/portal/services", tenantSlug)} className="hover:text-foreground">
              Services
            </Link>
            <Link href={portalHref("/portal/kb", tenantSlug)} className="hover:text-foreground">
              Help articles
            </Link>
            <span className="text-muted-foreground/70">Powered by DeskNaija</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
