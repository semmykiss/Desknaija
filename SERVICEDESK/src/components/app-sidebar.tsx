"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  House,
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
  X,
  Headset,
  Building2,
  LifeBuoy,
  PanelLeftClose,
  PanelLeftOpen,
  Phone,
  Database,
  Workflow,
  ClipboardCheck,
  CreditCard,
  Layers,
  Palette,
  FileText,
  GitBranch,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { DEFAULT_TERMINOLOGY, type Terminology } from "@/lib/terminology";
import { signOut } from "next-auth/react";

const iconMap = {
  dashboard: House,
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
  calls: Phone,
  organisation: Building2,
  services: LifeBuoy,
  data: Database,
  workflows: Workflow,
  approvals: ClipboardCheck,
  billing: CreditCard,
  modules: Layers,
  workspace: Palette,
  companies: Building2,
  forms: FileText,
  flows: GitBranch,
} as const;

type NavItem = {
  href: string;
  label: string;
  icon: keyof typeof iconMap;
  /** Any one of these permissions reveals the item. Omit for always-visible items. */
  anyOf?: string[];
  /** Short descriptor shown in search results */
  description?: string;
};

export function AppSidebar({
  role,
  name,
  email,
  permissions = [],
  mobileOpen = false,
  onMobileClose,
  collapsed = false,
  onToggleCollapse,
  terminology,
  brandLogoUrl = null,
}: {
  role: string;
  name: string;
  email: string;
  permissions?: string[];
  mobileOpen?: boolean;
  onMobileClose?: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  terminology?: Terminology;
  brandLogoUrl?: string | null;
}) {
  const t = terminology ?? DEFAULT_TERMINOLOGY;
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const pathname = usePathname();
  const router = useRouter();
  const can = (anyOf?: string[]) =>
    !anyOf || anyOf.some((p) => permissions.includes(p));

  const workspaceItems: NavItem[] = useMemo(
    () =>
      (
        [
          {
            href: "/dashboard",
            label: "Home",
            icon: "dashboard",
            description: "Workspace home and key metrics",
          },
          {
            href: "/dashboard/tickets",
            label: t.ticketPlural,
            icon: "tickets",
            anyOf: ["ticket.view"],
            description: "Queues, filters and ticket list",
          },
          {
            href: "/dashboard/chat",
            label: t.chatLabel,
            icon: "chat",
            anyOf: ["chat.view"],
            description: "Real-time visitor conversations",
          },
          {
            href: "/dashboard/chat/routing",
            label: "Chat Routing",
            icon: "workflows",
            anyOf: ["chat.view"],
            description: "Route chats to online agents",
          },
          {
            href: "/dashboard/chat/flows",
            label: "Chat Flows",
            icon: "flows",
            anyOf: ["chat.view"],
            description: "Guided chat walkthroughs and instant answers",
          },
          {
            href: "/dashboard/calls",
            label: "Call Center",
            icon: "calls",
            anyOf: ["call.view"],
            description: "Numbers, IVR and consented recordings",
          },
          {
            href: "/dashboard/customers",
            label: t.customerPlural,
            icon: "customers",
            anyOf: ["customer.view"],
            description: "Contacts and visitor intelligence",
          },
          {
            href: "/dashboard/companies",
            label: "Companies",
            icon: "companies",
            anyOf: ["company.view"],
            description: "B2B accounts and linked contacts",
          },
          {
            href: "/dashboard/forms",
            label: "Web Forms",
            icon: "forms",
            anyOf: ["form.view", "form.manage"],
            description: "Public intake forms that create tickets",
          },
          {
            href: "/dashboard/modules",
            label: "Modules",
            icon: "modules",
            anyOf: ["record.view", "customize.manage"],
            description: "Custom registers and records",
          },
          {
            href: "/dashboard/analytics",
            label: "Analytics",
            icon: "analytics",
            anyOf: ["report.view"],
            description: "SLA, CSAT and agent performance",
          },
        ] as NavItem[]
      ).filter((i) => can(i.anyOf)),
    [permissions, t],
  );

  const operationsItems: NavItem[] = useMemo(
    () =>
      (
        [
          {
            href: "/dashboard/knowledge",
            label: t.kbLabel,
            icon: "knowledge",
            anyOf: ["kb.view"],
            description: "Help articles and categories",
          },
          {
            href: "/dashboard/services",
            label: "Services",
            icon: "services",
            anyOf: ["kb.view"],
            description: "Service catalogue for the portal",
          },
          {
            href: "/dashboard/canned",
            label: "Canned Replies",
            icon: "canned",
            anyOf: ["canned.view"],
            description: "Saved replies and macros",
          },
          {
            href: "/dashboard/automations",
            label: "Automations",
            icon: "automations",
            anyOf: ["automation.view"],
            description: "Rules for routing and actions",
          },
          {
            href: "/dashboard/workflows",
            label: "Workflows",
            icon: "workflows",
            anyOf: ["workflow.view"],
            description: "Multi-step ticket workflows and run history",
          },
          {
            href: "/dashboard/approvals",
            label: "Approvals",
            icon: "approvals",
            anyOf: ["approval.view", "approval.request", "approval.decide"],
            description: "Approval requests on tickets",
          },
          {
            href: "/dashboard/sla",
            label: "SLA Policies",
            icon: "sla",
            anyOf: ["sla.view"],
            description: "Response and resolution targets",
          },
          {
            href: "/dashboard/agents",
            label: t.agentPlural,
            icon: "agents",
            anyOf: ["user.view"],
            description: "Agents, teams and availability",
          },
          {
            href: "/dashboard/workspace",
            label: "Workspace Studio",
            icon: "workspace",
            anyOf: ["settings.view", "customize.manage"],
            description: "Industry packs, terminology and customisation",
          },
          {
            href: "/dashboard/data",
            label: "Import / Export",
            icon: "data",
            anyOf: ["data.export", "data.import"],
            description: "Bulk CSV/JSON export and CSV import",
          },
          {
            href: "/dashboard/organisation",
            label: "Organisation",
            icon: "organisation",
            anyOf: [
              "department.view",
              "role.view",
              "group.view",
              "user.view",
              "audit.view",
            ],
            description: "Departments, roles, members and audit log",
          },
          {
            href: "/dashboard/billing",
            label: "Billing & Plan",
            icon: "billing",
            anyOf: ["billing.view"],
            description: "Subscription, invoices and payment methods",
          },
          {
            href: "/dashboard/settings",
            label: "Settings",
            icon: "settings",
            anyOf: ["settings.view"],
            description: "Profile, workspace, channels and API keys",
          },
        ] as NavItem[]
      ).filter((i) => can(i.anyOf)),
    [permissions, t],
  );

  const isActive = (href: string) =>
    pathname === href || (href !== "/dashboard" && pathname.startsWith(href));

  const q = query.trim().toLowerCase();
  const matches = (item: NavItem) =>
    !q ||
    item.label.toLowerCase().includes(q) ||
    (item.description ?? "").toLowerCase().includes(q);
  const filteredWorkspace = workspaceItems.filter(matches);
  const filteredOperations = operationsItems.filter(matches);
  const flatMatches = [...filteredWorkspace, ...filteredOperations];

  function onSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      setQuery("");
      e.currentTarget.blur();
    } else if (e.key === "Enter" && q && flatMatches.length > 0) {
      e.preventDefault();
      go(flatMatches[0].href);
    }
  }

  function go(href: string) {
    setQuery("");
    onMobileClose?.();
    router.push(href);
  }

  const NavLink = ({
    item,
    forceExpanded = false,
  }: {
    item: NavItem;
    forceExpanded?: boolean;
  }) => {
    const Icon = iconMap[item.icon];
    const active = isActive(item.href);
    const showLabel = forceExpanded || !collapsed;
    return (
      <li key={item.href}>
        <Link
          href={item.href}
          onClick={() => {
            setQuery("");
            onMobileClose?.();
          }}
          title={showLabel ? undefined : item.label}
          aria-label={showLabel ? undefined : item.label}
          aria-current={active ? "page" : undefined}
          className={cn(
            "group relative flex items-center gap-2.5 rounded-md px-3 py-2 text-[13px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--sidebar-accent))]",
            showLabel ? "justify-start" : "justify-center px-0",
            active
              ? "bg-[hsl(var(--sidebar-active))] text-[hsl(var(--sidebar-active-foreground))]"
              : "text-[hsl(var(--sidebar-foreground))] hover:bg-[hsl(var(--sidebar-active))]/60 hover:text-white",
          )}
        >
          {active && (
            <span
              aria-hidden="true"
              className="absolute left-0 top-1/2 h-6 w-[3px] -translate-y-1/2 rounded-r-full bg-[hsl(var(--sidebar-accent))]"
            />
          )}
          <Icon
            className={cn(
              "h-[17px] w-[17px] shrink-0 transition-colors",
              active
                ? "text-[hsl(var(--sidebar-accent))]"
                : "text-[hsl(var(--sidebar-muted))] group-hover:text-white",
            )}
          />
          {showLabel && <span className="truncate">{item.label}</span>}
        </Link>
      </li>
    );
  };

  const NavGroup = ({ items, title }: { items: NavItem[]; title?: string }) => {
    if (items.length === 0) return null;
    if (collapsed) {
      return (
        <div
          className="mx-auto mb-2 h-px w-6 bg-[hsl(var(--sidebar-border))]"
          aria-hidden="true"
        />
      );
    }
    return (
      <p className="px-3 pb-1.5 pt-5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[hsl(var(--sidebar-label))]">
        {title}
      </p>
    );
  };

  return (
    <>
      {/* Mobile overlay */}
      <div
        className={cn(
          "fixed inset-0 z-40 bg-[hsl(263_69%_14%/0.6)] backdrop-blur-sm transition-opacity duration-200 lg:hidden",
          mobileOpen ? "opacity-100" : "pointer-events-none opacity-0",
        )}
        onClick={onMobileClose}
        aria-hidden="true"
      />

      <aside
        aria-label="Primary navigation"
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-[hsl(var(--sidebar-border))] bg-[hsl(var(--sidebar))] text-[hsl(var(--sidebar-foreground))] shadow-[var(--shadow-xl)] transition-[transform,width] duration-200 ease-out lg:sticky lg:top-0 lg:z-30 lg:h-dvh lg:shrink-0 lg:translate-x-0 lg:shadow-none",
          mobileOpen ? "translate-x-0" : "-translate-x-full",
          collapsed ? "lg:w-[40px]" : "lg:w-256",
        )}
      >
        {/* Brand */}
        <div
          className={cn(
            "relative flex h-16 shrink-0 items-center gap-3 border-b border-[hsl(var(--sidebar-border))]",
            collapsed ? "justify-center px-2" : "px-4",
          )}
        >
          <Link
            href="/dashboard"
            className="flex min-w-0 items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--sidebar-accent))]"
          >
            {brandLogoUrl ? (
              <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md border border-[hsl(var(--sidebar-border))] bg-white p-1">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={brandLogoUrl}
                  alt="Workspace logo"
                  className="h-full w-full object-contain"
                />
              </span>
            ) : (
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-brass text-[hsl(var(--sidebar))]">
                <Headset className="h-[18px] w-[18px]" />
              </span>
            )}
            {!collapsed && (
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-bold tracking-tight text-white">
                  DeskNaija
                </span>
                <span className="block text-[10px] font-semibold uppercase tracking-[0.16em] text-[hsl(var(--sidebar-accent))]">
                  Support desk
                </span>
              </span>
            )}
          </Link>
          {!collapsed && onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="ml-auto hidden h-8 w-8 items-center justify-center rounded-lg text-[hsl(var(--sidebar-muted))] transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--sidebar-accent))] lg:inline-flex"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onMobileClose}
            aria-label="Close navigation"
            className="ml-auto inline-flex h-8 w-8 items-center justify-center rounded-lg text-[hsl(var(--sidebar-muted))] transition-colors hover:bg-white/[0.06] hover:text-white lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {collapsed && onToggleCollapse && (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Expand sidebar"
            title="Expand sidebar"
            className="relative mx-auto mt-3 hidden h-8 w-9 items-center justify-center rounded-lg text-[hsl(var(--sidebar-muted))] transition-colors hover:bg-white/[0.06] hover:text-white lg:inline-flex"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        )}

        {/* Search menu */}
        {!collapsed ? (
          <div className="relative px-3.5 pt-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[hsl(var(--sidebar-muted))]" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onSearchKeyDown}
                placeholder="Search menu…"
                aria-label="Search navigation"
                className="h-9 w-full rounded-lg border border-[hsl(var(--sidebar-border))] bg-white/[0.035] pl-9 pr-8 text-xs text-white placeholder:text-[hsl(var(--sidebar-muted))] transition-colors focus:border-[hsl(var(--sidebar-accent))]/70 focus:bg-white/[0.05] focus:outline-none focus:ring-2 focus:ring-[hsl(var(--sidebar-accent))]/25"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    searchRef.current?.focus();
                  }}
                  aria-label="Clear menu search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-[hsl(var(--sidebar-muted))] hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : (
                <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-[hsl(var(--sidebar-border))] px-1 py-px font-mono text-[9px] text-[hsl(var(--sidebar-muted))] sm:block">
                  /
                </kbd>
              )}
            </div>
          </div>
        ) : null}

        {/* Nav */}
        <nav
          aria-label="Workspace modules"
          className="scrollbar-thin relative flex-1 overflow-y-auto px-3.5 pb-4 pt-1"
        >
          {q && flatMatches.length === 0 ? (
            <div className="px-3 py-8 text-center">
              <p className="text-xs font-medium text-white">No modules found</p>
              <p className="mt-1 text-[11px] text-[hsl(var(--sidebar-muted))]">
                Try “tickets”, “SLA” or “settings”.
              </p>
            </div>
          ) : q ? (
            <div className="pt-3">
              <p className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[hsl(var(--sidebar-label))]">
                {flatMatches.length} result{flatMatches.length === 1 ? "" : "s"}
              </p>
              <ul className="space-y-0.5">
                {flatMatches.map((item) => (
                  <NavLink key={item.href} item={item} forceExpanded />
                ))}
              </ul>
            </div>
          ) : (
            <>
              <NavGroup items={workspaceItems} title="Workspace" />
              <ul className="space-y-0.5">
                {workspaceItems.map((item) => (
                  <NavLink key={item.href} item={item} />
                ))}
              </ul>
              <NavGroup items={operationsItems} title="Operations" />
              <ul className="space-y-0.5">
                {operationsItems.map((item) => (
                  <NavLink key={item.href} item={item} />
                ))}
              </ul>
            </>
          )}
        </nav>

        {/* User footer */}
        <div className="relative border-t border-[hsl(var(--sidebar-border))] p-3">
          <div
            className={cn(
              "flex items-center gap-2.5 rounded-xl px-1.5 py-1.5",
              collapsed && "flex-col gap-2 px-0",
            )}
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brass text-xs font-semibold text-[hsl(var(--sidebar))]">
              {name.charAt(0).toUpperCase()}
            </div>
            {!collapsed && (
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-white">
                  {name}
                </p>
                <p className="truncate text-[10px] text-[hsl(var(--sidebar-muted))]">
                  {email}
                </p>
              </div>
            )}
            <button
              type="button"
              onClick={() => void signOut({ callbackUrl: "/" })}
              aria-label="Sign out"
              title="Sign out"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[hsl(var(--sidebar-muted))] transition-colors hover:bg-white/[0.08] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--sidebar-accent))]"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
