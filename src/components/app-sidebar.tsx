"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Ticket,
  Users,
  BarChart3,
  Settings,
  Zap,
  ShieldCheck,
  MessageSquareText,
  BookOpen,
  Search,
  LogOut,
  Menu,
  Headset,
  ChevronDown,
  Building2,
  LifeBuoy,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const iconMap = {
  dashboard: LayoutDashboard,
  tickets: Ticket,
  customers: Users,
  analytics: BarChart3,
  settings: Settings,
  agents: Users,
  automations: Zap,
  sla: ShieldCheck,
  canned: MessageSquareText,
  knowledge: BookOpen,
  chat: MessageSquareText,
  organisation: Building2,
  services: LifeBuoy,
} as const;

type NavItem = {
  href: string;
  label: string;
  icon: keyof typeof iconMap;
  /** Any one of these permissions reveals the item. Omit for always-visible items. */
  anyOf?: string[];
};

export function AppSidebar({
  role,
  name,
  email,
  permissions = [],
}: {
  role: string;
  name: string;
  email: string;
  permissions?: string[];
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const pathname = usePathname();
  const can = (anyOf?: string[]) => !anyOf || anyOf.some((p) => permissions.includes(p));

  const workspaceItems: NavItem[] = ([
    { href: "/dashboard", label: "Overview", icon: "dashboard" },
    { href: "/dashboard/tickets", label: "Tickets", icon: "tickets", anyOf: ["ticket.view"] },
    { href: "/dashboard/chat", label: "Live Chat", icon: "chat", anyOf: ["chat.view"] },
    { href: "/dashboard/customers", label: "Customers", icon: "customers", anyOf: ["customer.view"] },
    { href: "/dashboard/analytics", label: "Analytics", icon: "analytics", anyOf: ["report.view"] },
  ] as NavItem[]).filter((i) => can(i.anyOf));

  const operationsItems: NavItem[] = ([
    { href: "/dashboard/knowledge", label: "Knowledge Base", icon: "knowledge", anyOf: ["kb.view"] },
    { href: "/dashboard/services", label: "Services", icon: "services", anyOf: ["kb.view"] },
    { href: "/dashboard/canned", label: "Canned Replies", icon: "canned", anyOf: ["canned.view"] },
    { href: "/dashboard/automations", label: "Automations", icon: "automations", anyOf: ["automation.view"] },
    { href: "/dashboard/sla", label: "SLA Policies", icon: "sla", anyOf: ["sla.view"] },
    { href: "/dashboard/agents", label: "Agents", icon: "agents", anyOf: ["user.view"] },
    {
      href: "/dashboard/organisation",
      label: "Organisation",
      icon: "organisation",
      anyOf: ["department.view", "role.view", "group.view", "user.view", "audit.view"],
    },
    { href: "/dashboard/settings", label: "Settings", icon: "settings", anyOf: ["settings.view"] },
  ] as NavItem[]).filter((i) => can(i.anyOf));

  const isActive = (href: string) =>
    pathname === href || (href !== "/dashboard" && pathname.startsWith(href));

  const NavList = ({ items, title }: { items: NavItem[]; title?: string }) => (
    <div>
      {title && (
        <p className="px-3 pb-2 pt-6 text-[10px] font-semibold uppercase tracking-[0.14em] text-[hsl(var(--sidebar-muted))]">
          {title}
        </p>
      )}
      <ul className="space-y-0.5">
        {items.map((item) => {
          const Icon = iconMap[item.icon];
          const active = isActive(item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={cn(
                  "group relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                  active
                    ? "bg-white/[0.08] text-white"
                    : "text-[hsl(var(--sidebar-muted))] hover:bg-white/[0.04] hover:text-white"
                )}
              >
                {/* Left accent bar for the active item */}
                {active && (
                  <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-[hsl(var(--sidebar-accent))]" />
                )}
                <Icon
                  className={cn(
                    "h-4 w-4 shrink-0 transition-colors",
                    active
                      ? "text-[hsl(var(--sidebar-accent))]"
                      : "text-[hsl(var(--sidebar-muted))] group-hover:text-white"
                  )}
                />
                <span className="truncate">{item.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );

  return (
    <>
      {/* Mobile toggle */}
      <button
        type="button"
        onClick={() => setMobileOpen(true)}
        className="fixed left-4 top-3 z-50 flex h-10 w-10 items-center justify-center rounded-lg bg-[hsl(var(--sidebar))] text-white shadow-lg lg:hidden"
        aria-label="Open menu"
      >
        <Menu className="h-5 w-5" />
      </button>

      {/* Mobile overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-64 flex-col bg-[hsl(var(--sidebar))] text-[hsl(var(--sidebar-foreground))] transition-transform duration-200 lg:static lg:translate-x-0",
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        )}
      >
        {/* Brand */}
        <div className="flex h-16 items-center gap-3 border-b border-[hsl(var(--sidebar-border))] px-5">
          <div className="gradient-brand flex h-9 w-9 items-center justify-center rounded-xl shadow-md">
            <Headset className="h-5 w-5 text-white" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold tracking-tight text-white">DeskNaija</p>
            <p className="text-[10px] font-medium uppercase tracking-wider text-[hsl(var(--sidebar-muted))]">
              Support Suite
            </p>
          </div>
        </div>

        {/* Workspace switcher */}
        <div className="px-4 pt-4">
          <button
            type="button"
            className="flex w-full items-center gap-2.5 rounded-lg border border-[hsl(var(--sidebar-border))] bg-white/[0.03] px-3 py-2 text-left transition-colors hover:bg-white/[0.06]"
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[hsl(var(--sidebar-accent))]/20 text-[10px] font-bold text-[hsl(var(--sidebar-accent))]">
              D
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-semibold text-white">DeskNaija Demo</span>
              <span className="block text-[10px] capitalize text-[hsl(var(--sidebar-muted))]">{role} workspace</span>
            </span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--sidebar-muted))]" />
          </button>
        </div>

        {/* Search menu */}
        <div className="px-4 pt-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[hsl(var(--sidebar-muted))]" />
            <input
              type="text"
              placeholder="Search menu..."
              className="h-9 w-full rounded-lg border border-[hsl(var(--sidebar-border))] bg-white/[0.03] pl-9 pr-3 text-xs text-white placeholder:text-[hsl(var(--sidebar-muted))] focus:border-[hsl(var(--sidebar-accent))] focus:bg-white/[0.05] focus:outline-none focus:ring-1 focus:ring-[hsl(var(--sidebar-accent))]"
            />
          </div>
        </div>

        {/* Nav */}
        <nav className="flex-1 overflow-y-auto px-4 pb-4 pt-1">
          <NavList items={workspaceItems} title="Workspace" />
          <NavList items={operationsItems} title="Operations" />
        </nav>

        {/* User footer */}
        <div className="border-t border-[hsl(var(--sidebar-border))] p-3">
          <div className="flex items-center gap-3 rounded-lg px-2 py-1.5">
            <div className="gradient-brand flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white">
              {name.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-white">{name}</p>
              <p className="truncate text-[10px] text-[hsl(var(--sidebar-muted))]">{email}</p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0 text-[hsl(var(--sidebar-muted))] hover:bg-white/10 hover:text-white"
              asChild
            >
              <a href="/api/auth/signout" aria-label="Log out">
                <LogOut className="h-4 w-4" />
              </a>
            </Button>
          </div>
        </div>
      </aside>
    </>
  );
}