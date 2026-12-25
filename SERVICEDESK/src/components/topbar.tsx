"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Search,
  ChevronDown,
  LogOut,
  Settings,
  UserCircle,
  HelpCircle,
  Menu,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { NotificationBell } from "@/components/notification-bell";
import { signOut } from "next-auth/react";

export function Topbar({
  name,
  role,
  email,
  permissions = [],
  onMenuClick,
}: {
  name: string;
  role: string;
  email: string;
  permissions?: string[];
  onMenuClick?: () => void;
}) {
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const mobileSearchRef = useRef<HTMLInputElement>(null);

  const canSettings = permissions.includes("settings.view");
  const canCustomers = permissions.includes("customer.view");

  // Global ⌘K / Ctrl+K focuses search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
      if (e.key === "Escape") {
        setUserMenuOpen(false);
        setMobileSearchOpen(false);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!userMenuOpen) return;
    const onClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node))
        setUserMenuOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [userMenuOpen]);

  useEffect(() => {
    if (mobileSearchOpen) mobileSearchRef.current?.focus();
  }, [mobileSearchOpen]);

  const SearchForm = ({
    inputRef,
    compact = false,
  }: {
    inputRef: React.RefObject<HTMLInputElement | null>;
    compact?: boolean;
  }) => (
    <form
      action="/dashboard/tickets"
      method="GET"
      className={cn("relative", compact ? "w-full" : "max-w-md flex-1")}
    >
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <input
        ref={inputRef}
        type="search"
        name="search"
        placeholder="Search tickets, customers, articles…"
        aria-label="Search tickets"
        className={cn(
          "h-9 w-full rounded-md border border-input bg-card pl-9 pr-14 text-sm text-foreground placeholder:text-muted-foreground/80 transition-colors focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring/30",
          !compact && "pr-14",
        )}
      />
      <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 items-center gap-0.5 rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground md:inline-flex">
        ⌘K
      </kbd>
    </form>
  );

  return (
    <header className="sticky top-0 z-30 flex min-h-16 w-full min-w-0 shrink-0 items-center gap-3 border-b border-border bg-card px-4 py-2 sm:px-6 lg:px-8">
      {/* Mobile navigation trigger */}
      {onMenuClick && (
        <button
          type="button"
          onClick={onMenuClick}
          aria-label="Open navigation"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border/80 bg-card text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 lg:hidden"
        >
          <Menu className="h-[18px] w-[18px]" />
        </button>
      )}

      {/* Desktop search */}
      <div className="hidden flex-1 sm:flex">
        <SearchForm inputRef={searchRef} />
      </div>
      <div className="flex-1 sm:hidden" />

      <div className="flex items-center gap-1 sm:gap-1.5">
        {/* Mobile search toggle */}
        <button
          type="button"
          onClick={() => setMobileSearchOpen((v) => !v)}
          className="inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 sm:hidden"
          aria-label={mobileSearchOpen ? "Close search" : "Search"}
          aria-expanded={mobileSearchOpen}
        >
          {mobileSearchOpen ? (
            <X className="h-[18px] w-[18px]" />
          ) : (
            <Search className="h-[18px] w-[18px]" />
          )}
        </button>

        {/* Help - links to the customer help centre */}
        <Link
          href="/portal"
          title="Help centre"
          aria-label="Help centre"
          className="hidden h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 sm:inline-flex"
        >
          <HelpCircle className="h-[18px] w-[18px]" />
        </Link>

        {/* Notifications */}
        <NotificationBell />

        <span
          className="mx-1 hidden h-6 w-px bg-border sm:block"
          aria-hidden="true"
        />

        {/* User menu */}
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setUserMenuOpen((v) => !v)}
            aria-haspopup="menu"
            aria-expanded={userMenuOpen}
            className="flex items-center gap-2 rounded-md py-1 pl-1 pr-1.5 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <span className="relative flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary ring-1 ring-border">
              {name.charAt(0).toUpperCase()}
              <span
                className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded border-2 border-[hsl(var(--surface))] bg-success"
                aria-hidden="true"
              />
            </span>
            <span className="hidden text-left md:block">
              <span className="block max-w-[9rem] truncate text-xs font-semibold leading-tight">
                {name}
              </span>
              <span className="block max-w-[9rem] truncate text-[11px] capitalize leading-tight text-muted-foreground">
                {role}
              </span>
            </span>
            <ChevronDown
              className={cn(
                "h-3.5 w-3.5 text-muted-foreground transition-transform duration-150",
                userMenuOpen && "rotate-180",
              )}
            />
          </button>

          {userMenuOpen && (
            <div
              role="menu"
              className="absolute right-0 z-40 mt-2 w-60 overflow-hidden rounded-xl border border-border/80 bg-card animate-scale-in"
            >
              <div className="flex items-center gap-3 border-b border-border/70 bg-muted/30 px-4 py-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary ring-1 ring-border">
                  {name.charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {email}
                  </p>
                </div>
              </div>
              <div className="p-1.5">
                {canSettings && (
                  <Link
                    href="/dashboard/settings"
                    role="menuitem"
                    className="flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors hover:bg-accent"
                    onClick={() => setUserMenuOpen(false)}
                  >
                    <Settings className="h-4 w-4 text-muted-foreground" />{" "}
                    Settings
                  </Link>
                )}
                {canCustomers && (
                  <Link
                    href="/dashboard/customers"
                    role="menuitem"
                    className="flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors hover:bg-accent"
                    onClick={() => setUserMenuOpen(false)}
                  >
                    <UserCircle className="h-4 w-4 text-muted-foreground" />{" "}
                    Customers
                  </Link>
                )}
                <Link
                  href="/portal"
                  role="menuitem"
                  className="flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors hover:bg-accent"
                  onClick={() => setUserMenuOpen(false)}
                >
                  <HelpCircle className="h-4 w-4 text-muted-foreground" /> Help
                  centre
                </Link>
              </div>
              <div className="border-t border-border/70 p-1.5">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setUserMenuOpen(false);
                    void signOut({ callbackUrl: "/" });
                  }}
                  className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm text-destructive transition-colors hover:bg-destructive/10"
                >
                  <LogOut className="h-4 w-4" /> Sign out
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Mobile search sheet */}
      {mobileSearchOpen && (
        <div className="absolute inset-x-0 top-full z-20 border-b border-border/70 bg-card p-3 sm:hidden">
          <SearchForm inputRef={mobileSearchRef} compact />
        </div>
      )}
    </header>
  );
}
