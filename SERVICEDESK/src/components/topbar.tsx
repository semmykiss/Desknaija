"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  MagnifyingGlass,
  CaretDown,
  SignOut,
  Gear,
  UserCircle,
  User as UserRound,
  Question,
  List,
  X,
  SidebarSimple as PanelLeftClose,
  SidebarSimple as PanelLeftOpen,
} from "@phosphor-icons/react/ssr";
import { cn } from "@/lib/utils";
import { NotificationBell } from "@/components/notification-bell";
import { ThemeToggle } from "@/components/theme-toggle";
import { signOut } from "next-auth/react";
import {
  contrastTextOn,
  normalizeProfileColor,
  profileInitials,
} from "@/lib/profile";

export function Topbar({
  name,
  displayName = null,
  avatarUrl = null,
  profileColor = null,
  role,
  email,
  permissions = [],
  onMenuClick,
  sidebarCollapsed = false,
  onToggleSidebar,
}: {
  name: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  profileColor?: string | null;
  role: string;
  email: string;
  permissions?: string[];
  onMenuClick?: () => void;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
}) {
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const mobileSearchRef = useRef<HTMLInputElement>(null);

  const canSettings = permissions.includes("settings.view");
  const canCustomers = permissions.includes("customer.view");
  const shownName = (displayName ?? "").trim() || name;
  const initials = profileInitials(shownName);
  const accent = normalizeProfileColor(profileColor);
  const avatarStyle = accent
    ? { backgroundColor: accent, color: contrastTextOn(accent) }
    : undefined;
  const avatarImage =
    avatarUrl && !avatarFailed ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatarUrl}
        alt=""
        className="h-full w-full object-cover"
        onError={() => setAvatarFailed(true)}
      />
    ) : null;

  useEffect(() => {
    setAvatarFailed(false);
  }, [avatarUrl]);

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
      <MagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <input
        ref={inputRef}
        type="search"
        name="search"
        placeholder="Search tickets, customers, articles…"
        aria-label="Search tickets"
        className={cn(
          "h-9 w-full rounded-lg border border-input bg-background/70 pl-9 pr-14 text-sm text-foreground shadow-xs transition-[border-color,background-color,box-shadow] placeholder:text-muted-foreground/65 hover:border-foreground/20 focus:border-ring focus:bg-card focus:outline-none focus:ring-2 focus:ring-ring/20",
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
          <List className="h-[18px] w-[18px]" />
        </button>
      )}

      {/* Desktop sidebar expand/collapse toggle */}
      {onToggleSidebar && (
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label={
            sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"
          }
          title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!sidebarCollapsed}
          className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border/80 bg-card text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 lg:inline-flex"
        >
          {sidebarCollapsed ? (
            <PanelLeftOpen className="h-[18px] w-[18px]" />
          ) : (
            <PanelLeftClose className="h-[18px] w-[18px]" />
          )}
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
            <MagnifyingGlass className="h-[18px] w-[18px]" />
          )}
        </button>

        {/* Help - links to the customer help centre */}
        <Link
          href="/portal"
          title="Help centre"
          aria-label="Help centre"
          className="hidden h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 sm:inline-flex"
        >
          <Question className="h-[18px] w-[18px]" />
        </Link>

        {/* Light / dark theme */}
        <ThemeToggle />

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
            <span className="relative inline-flex h-8 w-8 shrink-0">
              <span
                className={cn(
                  "flex h-8 w-8 items-center justify-center overflow-hidden rounded-full text-xs font-semibold ring-1 ring-border",
                  !accent && "bg-primary/10 text-primary",
                )}
                style={avatarStyle}
              >
                {avatarImage ?? initials}
              </span>
              <span
                className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded border-2 border-[hsl(var(--surface))] bg-success"
                aria-hidden="true"
              />
            </span>
            <span className="hidden text-left md:block">
              <span className="block max-w-[9rem] truncate text-xs font-semibold leading-tight">
                {shownName}
              </span>
              <span className="block max-w-[9rem] truncate text-[11px] capitalize leading-tight text-muted-foreground">
                {role}
              </span>
            </span>
            <CaretDown
              className={cn(
                "h-3.5 w-3.5 text-muted-foreground transition-transform duration-150",
                userMenuOpen && "rotate-180",
              )}
            />
          </button>

          {userMenuOpen && (
            <div
              role="menu"
              className="absolute right-0 z-40 mt-2 w-64 overflow-hidden rounded-xl border border-border bg-card shadow-[var(--shadow-xl)] animate-scale-in"
            >
              <Link
                href="/dashboard/profile"
                role="menuitem"
                onClick={() => setUserMenuOpen(false)}
                className="flex items-center gap-3 border-b border-border/70 bg-muted/35 px-4 py-3.5 transition-colors hover:bg-muted/60"
              >
                <span
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full text-sm font-semibold ring-1 ring-border",
                    !accent && "bg-primary/10 text-primary",
                  )}
                  style={avatarStyle}
                >
                  {avatarImage ?? initials}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">
                    {shownName}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {email}
                  </span>
                </span>
              </Link>
              <div className="p-1.5">
                <Link
                  href="/dashboard/profile"
                  role="menuitem"
                  className="flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors hover:bg-accent"
                  onClick={() => setUserMenuOpen(false)}
                >
                  <UserRound className="h-4 w-4 text-muted-foreground" /> My
                  profile
                </Link>
                {canSettings && (
                  <Link
                    href="/dashboard/settings"
                    role="menuitem"
                    className="flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors hover:bg-accent"
                    onClick={() => setUserMenuOpen(false)}
                  >
                    <Gear className="h-4 w-4 text-muted-foreground" />{" "}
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
                  <Question className="h-4 w-4 text-muted-foreground" /> Help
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
                  <SignOut className="h-4 w-4" /> Sign out
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Mobile search sheet */}
      {mobileSearchOpen && (
        <div className="absolute inset-x-0 top-full z-20 border-b border-border/70 bg-card p-3 shadow-[var(--shadow-md)] sm:hidden">
          <SearchForm inputRef={mobileSearchRef} compact />
        </div>
      )}
    </header>
  );
}
