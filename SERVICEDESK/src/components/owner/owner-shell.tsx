"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Buildings,
  CreditCard,
  SquaresFour,
  CircleNotch,
  SignOut,
  List,
  Plug,
  Scroll,
  ShieldCheck,
  X,
} from "@phosphor-icons/react/ssr";
import { cn } from "@/lib/utils";
import { ThemeToggle } from "@/components/theme-toggle";

const NAV = [
  { href: "/owner", label: "Overview", icon: SquaresFour, exact: true },
  { href: "/owner/billing", label: "Billing", icon: CreditCard },
  { href: "/owner/tenants", label: "Workspaces", icon: Buildings },
  { href: "/owner/provider-apps", label: "Provider apps", icon: Plug },
  { href: "/owner/owners", label: "Platform owners", icon: ShieldCheck },
  { href: "/owner/activity", label: "Activity", icon: Scroll },
];

export function OwnerShell({
  owner,
  rootDomain,
  children,
}: {
  owner: { id: string; name: string; email: string };
  rootDomain: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    setSigningOut(true);
    await fetch("/api/platform/auth/logout", { method: "POST" }).catch(
      () => null,
    );
    window.location.assign("/");
  }

  const initials =
    owner.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? "")
      .join("") || "OP";

  const nav = (
    <nav aria-label="Platform console" className="mt-6 space-y-0.5">
      {NAV.map((item) => {
        const active = item.exact
          ? pathname === item.href
          : pathname === item.href || pathname.startsWith(`${item.href}/`);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => setMobileOpen(false)}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative flex items-center gap-3 rounded-md px-3 py-2 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--sidebar-accent))]",
              active
                ? "bg-sidebar-active text-sidebar-active-foreground"
                : "text-sidebar-foreground hover:bg-sidebar-active/60 hover:text-white",
            )}
          >
            {active && (
              <span
                aria-hidden="true"
                className="absolute left-0 top-1/2 h-6 w-[3px] -translate-y-1/2 rounded-r-full bg-sidebar-accent"
              />
            )}
            <Icon
              className={cn(
                "h-4 w-4 shrink-0",
                active ? "text-sidebar-accent" : "text-sidebar-muted",
              )}
            />
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );

  const brand = (onDark: boolean) => (
    <Link
      href="/owner"
      className={cn(
        "flex items-center gap-2.5 rounded-md focus-visible:outline-none focus-visible:ring-2",
        onDark ? "focus-visible:ring-[hsl(var(--sidebar-accent))]" : "focus-visible:ring-ring"
      )}
      onClick={() => setMobileOpen(false)}
    >
      <span className="flex h-9 w-9 items-center justify-center rounded-md bg-brass text-sidebar">
        <ShieldCheck className="h-4 w-4" />
      </span>
      <span>
        <span className={cn("block text-[15px] font-bold tracking-tight", onDark ? "text-white" : "text-foreground")}>
          DeskNaija
        </span>
        <span
          className={cn(
            "block text-[10px] font-semibold uppercase tracking-[0.16em]",
            onDark ? "text-sidebar-accent" : "text-brass-text"
          )}
        >
          Platform console
        </span>
      </span>
    </Link>
  );

  const footer = (
    <div className="space-y-3 border-t border-sidebar-border pt-4">
      <div className="flex items-center gap-3 px-1">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brass text-xs font-semibold text-sidebar">
          {initials}
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-white">
            {owner.name}
          </p>
          <p className="truncate text-[11px] text-sidebar-muted">
            {owner.email}
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={signOut}
        disabled={signingOut}
        className="flex h-9 w-full items-center justify-center gap-2 rounded-md border border-sidebar-border bg-sidebar-active/50 text-xs font-medium text-sidebar-foreground transition-colors hover:border-status-breached/50 hover:bg-status-breached/20 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--sidebar-accent))] disabled:opacity-60"
      >
        {signingOut ? (
          <CircleNotch className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <SignOut className="h-3.5 w-3.5" />
        )}
        Sign out
      </button>
      {/* Appearance toggle hidden for now.
      <div className="flex items-center justify-between gap-2 px-1">
        <span className="text-[11px] text-sidebar-muted">Appearance</span>
        <ThemeToggle tone="onDark" />
      </div>
      */}
      <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-sidebar-muted">
        <span>Root domain</span>
        <code className="truncate rounded border border-sidebar-border bg-sidebar-active/60 px-1.5 py-0.5 font-mono text-[10px] text-sidebar-foreground">
          {rootDomain}
        </code>
      </div>
    </div>
  );

  return (
    <div className="relative min-h-screen">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col justify-between border-r border-sidebar-border bg-sidebar px-4 py-5 lg:flex">
        <div>
          {brand(true)}
          {nav}
        </div>
        {footer}
      </aside>

      {/* Mobile header */}
      <header className="sticky top-0 z-40 flex h-16 items-center justify-between border-b border-border bg-card px-4 lg:hidden">
        {brand(false)}
        <div className="flex items-center gap-1.5">
          <ThemeToggle />
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation"
            className="rounded-md border border-border bg-card p-2 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <List className="h-4 w-4" />
          </button>
        </div>
      </header>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-[hsl(263_69%_14%/0.6)] backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="absolute inset-y-0 left-0 flex w-64 flex-col justify-between border-r border-sidebar-border bg-sidebar px-4 py-5">
            <div>
              <div className="flex items-center justify-between">
                {brand(true)}
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  aria-label="Close navigation"
                  className="rounded-md p-2 text-sidebar-muted hover:bg-sidebar-active hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--sidebar-accent))]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {nav}
            </div>
            {footer}
          </aside>
        </div>
      )}

      {/* Content */}
      <div className="relative lg:pl-64">
        <main className="mx-auto w-full min-w-0 max-w-[1920px] px-5 py-7 sm:px-8 sm:py-10 xl:px-10">
          {children}
        </main>
        <footer className="mx-auto flex w-full max-w-[1920px] flex-wrap items-center gap-x-2 gap-y-1 px-5 pb-8 text-[11px] text-muted-foreground sm:px-8 xl:px-10">
          <span>DeskNaija Platform Console</span>
          <span aria-hidden>&middot;</span>
          <span>Operator actions are recorded in the platform audit trail</span>
        </footer>
      </div>
    </div>
  );
}
