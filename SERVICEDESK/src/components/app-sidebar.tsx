"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  House,
  Ticket,
  Users,
  ChartBar,
  Gear,
  Lightning,
  ShieldCheck,
  ChatText,
  BookOpen,
  MagnifyingGlass,
  X,
  Headset,
  Buildings,
  Lifebuoy,
  SidebarSimple as PanelLeftClose,
  SidebarSimple as PanelLeftOpen,
  Phone,
  Database,
  FlowArrow,
  Clipboard,
  CreditCard,
  Eye,
  Stack,
  Palette,
  FileText,
  GitBranch,
  ListChecks,
} from "@phosphor-icons/react/ssr";
import { cn } from "@/lib/utils";
import { DEFAULT_TERMINOLOGY, type Terminology } from "@/lib/terminology";
import { contrastTextOn, normalizeProfileColor } from "@/lib/profile";

const iconMap = {
  dashboard: House,
  tickets: Ticket,
  customers: Users,
  analytics: ChartBar,
  settings: Gear,
  agents: Users,
  users: Users,
  automations: Lightning,
  sla: ShieldCheck,
  canned: ChatText,
  knowledge: BookOpen,
  chat: ChatText,
  monitor: Eye,
  calls: Phone,
  organisation: Buildings,
  services: Lifebuoy,
  data: Database,
  workflows: FlowArrow,
  approvals: Clipboard,
  billing: CreditCard,
  modules: Stack,
  workspace: Palette,
  companies: Buildings,
  forms: FileText,
  flows: GitBranch,
  tasks: ListChecks,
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

/* Sidebar-scoped palette (no global CSS or theme values changed). */
const RAIL_BG = "#202B36";
const PANEL_BG = "#202B36";
const ACCENT = "#315D79";
const ACCENT_SOFT = "#A9C3D6";
const ON_ACCENT = "#FFFFFF";
const DIVIDER = "#3A4754";
const ACCENT_FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A9C3D6] focus-visible:ring-offset-2 focus-visible:ring-offset-[#202B36]";

function initialsOf(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "U";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function AppSidebar({
  role,
  name,
  displayName = null,
  avatarUrl = null,
  profileColor = null,
  email,
  permissions = [],
  canMonitor = false,
  mobileOpen = false,
  onMobileClose,
  collapsed = false,
  onToggleCollapse,
  terminology,
  brandLogoUrl = null,
}: {
  role: string;
  name: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  profileColor?: string | null;
  email: string;
  permissions?: string[];
  /** Supervisor Monitor is only shown to supervisors and workspace admins. */
  canMonitor?: boolean;
  mobileOpen?: boolean;
  onMobileClose?: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  terminology?: Terminology;
  brandLogoUrl?: string | null;
}) {
  const t = terminology ?? DEFAULT_TERMINOLOGY;
  const [query, setQuery] = useState("");
  const [avatarFailed, setAvatarFailed] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const pathname = usePathname();
  const router = useRouter();
  useEffect(() => {
    setAvatarFailed(false);
  }, [avatarUrl]);
  const shownName = (displayName ?? "").trim() || name;
  const showAvatarImage = Boolean(avatarUrl) && !avatarFailed;
  const accent = normalizeProfileColor(profileColor);
  const avatarFallbackStyle = accent
    ? { backgroundColor: accent, color: contrastTextOn(accent) }
    : { backgroundColor: ACCENT, color: ON_ACCENT };
  const can = (anyOf?: string[]) =>
    !anyOf || anyOf.some((p) => permissions.includes(p));

  // "/" focuses the sidebar menu search (existing shortcut hint).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key !== "/" ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.defaultPrevented
      )
        return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      )
        return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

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
            href: "/dashboard/tasks",
            label: "Tasks",
            icon: "tasks",
            anyOf: ["task.view"],
            description: "Create, assign and track work to completion",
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
            href: "/dashboard/monitor",
            label: "Supervisor Monitor",
            icon: "monitor",
            anyOf: ["monitor.view"],
            description: "Monitor ongoing live chats across agents",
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
          {
            href: "/dashboard/reports",
            label: "Reports",
            icon: "analytics",
            anyOf: ["report.view"],
            description: "Ticket, agent, chat and call reports",
          },
          {
            href: "/dashboard/reports/executive",
            label: "Executive Report",
            icon: "analytics",
            anyOf: ["report.executive"],
            description: "Branded cross-module executive report",
          },
        ] as NavItem[]
      ).filter(
        (i) =>
          can(i.anyOf) &&
          (i.href !== "/dashboard/monitor" || canMonitor),
      ),
    [permissions, t, canMonitor],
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
            href: "/dashboard/users",
            label: "Users",
            icon: "users",
            anyOf: ["user.view"],
            description: "User accounts: create, edit and delete",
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

  const hasSettingsRoute = operationsItems.some(
    (i) => i.href === "/dashboard/settings",
  );

  const isActive = (href: string) =>
    pathname === href || (href !== "/dashboard" && pathname.startsWith(href));

  const byHref = useMemo(() => {
    const map = new Map<string, NavItem>();
    for (const item of [...workspaceItems, ...operationsItems])
      map.set(item.href, item);
    return map;
  }, [workspaceItems, operationsItems]);

  const pick = (...hrefs: string[]) =>
    hrefs.map((h) => byHref.get(h)).find((i): i is NavItem => Boolean(i));

  // Rail groups: Home; Inbox -> Tickets; Customers -> Customers;
  // Automate -> Chat Routing; Insights -> Analytics.
  const railTiles = useMemo(
    () =>
      [
        { key: "home", label: "Home", icon: "dashboard", target: "/dashboard" },
        {
          key: "inbox",
          label: "Inbox",
          icon: "tickets",
          target: "/dashboard/tickets",
          permission: ["ticket.view"],
        },
        {
          key: "tasks",
          label: "Tasks",
          icon: "tasks",
          target: "/dashboard/tasks",
          permission: ["task.view"],
        },
        {
          key: "customers",
          label: "Customers",
          icon: "customers",
          target: "/dashboard/customers",
          permission: ["customer.view"],
        },
        {
          key: "automate",
          label: "Automate",
          icon: "workflows",
          target: "/dashboard/chat/routing",
          permission: ["chat.view"],
        },
        {
          key: "insights",
          label: "Insights",
          icon: "analytics",
          target: "/dashboard/analytics",
          permission: ["report.view"],
        },
      ].filter((t) => can(t.permission)) as Array<{
        key: string;
        label: string;
        icon: keyof typeof iconMap;
        target: string;
        permission?: string[];
      }>,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [permissions],
  );

  // Module panel groups (all existing items retained verbatim, including terminology).
  const panelGroups: Array<{ title: string; items: NavItem[] }> = [
    {
      title: "Conversations",
      items: [
        pick("/dashboard/tickets"),
        pick("/dashboard/chat"),
        pick("/dashboard/monitor"),
        pick("/dashboard/calls"),
      ].filter((i): i is NavItem => Boolean(i)),
    },
    {
      title: "Work",
      items: [pick("/dashboard/tasks")].filter(
        (i): i is NavItem => Boolean(i),
      ),
    },
    {
      title: "Customers",
      items: [
        pick("/dashboard/customers"),
        pick("/dashboard/companies"),
        pick("/dashboard/forms"),
      ].filter((i): i is NavItem => Boolean(i)),
    },
    {
      title: "Automation",
      items: [
        pick("/dashboard/chat/routing"),
        pick("/dashboard/chat/flows"),
      ].filter((i): i is NavItem => Boolean(i)),
    },
    {
      title: "Insights",
      items: [
        pick("/dashboard/analytics"),
        pick("/dashboard/reports"),
      ].filter(
        (i): i is NavItem => Boolean(i),
      ),
    },
    {
      title: "Administration",
      items: [pick("/dashboard/modules")].filter(
        (i): i is NavItem => Boolean(i),
      ),
    },
    {
      title: "Operations",
      items: operationsItems.filter((i) => i.href !== "/dashboard/settings"),
    },
  ].filter((g) => g.items.length > 0);

  const q = query.trim().toLowerCase();
  const matches = (item: NavItem) =>
    !q ||
    item.label.toLowerCase().includes(q) ||
    (item.description ?? "").toLowerCase().includes(q);
  const allItems = [...workspaceItems, ...operationsItems];
  const flatMatches = allItems.filter(matches);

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

  // A rail tile is active when the current route is inside its linked area.
  const isRailActive = (tile: (typeof railTiles)[number]) =>
    isActive(tile.target);

  const NavLink = ({ item }: { item: NavItem; forceExpanded?: boolean }) => {
    const Icon = iconMap[item.icon];
    const active = isActive(item.href);
    return (
      <li key={item.href}>
        <Link
          href={item.href}
          onClick={() => {
            setQuery("");
            onMobileClose?.();
          }}
          title={item.label}
          aria-current={active ? "page" : undefined}
          style={
            active
              ? { backgroundColor: ACCENT, color: ON_ACCENT }
              : { color: "#E9EDF1" }
          }
          className={cn(
            "group flex items-center gap-2.5 rounded-md px-3 py-2 text-[13px] font-medium transition-colors duration-150",
            ACCENT_FOCUS,
            active
              ? "font-semibold hover:brightness-95"
              : "hover:bg-white/[0.08] hover:text-white",
          )}
        >
          <Icon
            className="h-[17px] w-[17px] shrink-0"
            style={active ? { color: ON_ACCENT } : { color: "#E9EDF1" }}
            aria-hidden="true"
          />
          <span className="truncate">{item.label}</span>
        </Link>
      </li>
    );
  };

  const userInitials = initialsOf(shownName);

  return (
    <>
      {/* Mobile overlay */}
      <div
        className={cn(
          "fixed inset-0 z-40 bg-[#0F172A]/60 backdrop-blur-sm transition-opacity duration-200 lg:hidden",
          mobileOpen ? "opacity-100" : "pointer-events-none opacity-0",
        )}
        onClick={onMobileClose}
        aria-hidden="true"
      />

      <aside
        aria-label="Primary navigation"
        style={{ backgroundColor: RAIL_BG }}
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-[348px] max-w-[calc(100vw-1rem)] flex-row border-r border-[#3A4754] text-white shadow-[var(--shadow-xl)] transition-[transform,width] duration-200 ease-out lg:sticky lg:top-0 lg:z-30 lg:h-dvh lg:shrink-0 lg:translate-x-0 lg:shadow-none",
          mobileOpen ? "translate-x-0" : "-translate-x-full",
          collapsed ? "lg:w-[84px]" : "lg:w-[348px]",
        )}
      >
        {/* Left rail — 84px */}
        <div
          style={{ backgroundColor: RAIL_BG }}
          className="flex w-[84px] shrink-0 flex-col items-center border-r border-[#3A4754]"
        >
          {/* Corporate blue round DN logo */}
          <div className="flex h-16 w-full shrink-0 items-center justify-center border-b border-[#3A4754]">
            <Link
              href="/dashboard"
              onClick={() => {
                setQuery("");
                onMobileClose?.();
              }}
              title="DeskNaija — Home"
              aria-label="DeskNaija — Home"
              style={{ backgroundColor: ACCENT, color: ON_ACCENT }}
              className={cn(
                "flex h-10 w-10 items-center justify-center rounded-full text-[13px] font-extrabold tracking-tight",
                ACCENT_FOCUS,
              )}
            >
              {brandLogoUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={brandLogoUrl}
                  alt="Workspace logo"
                  className="h-7 w-7 rounded-full object-contain"
                />
              ) : (
                "DN"
              )}
            </Link>
            <button
              type="button"
              onClick={onMobileClose}
              aria-label="Close navigation"
              className={cn(
                "ml-1 inline-flex h-7 w-7 items-center justify-center rounded-lg text-white/70 hover:bg-white/[0.08] hover:text-white lg:hidden",
                ACCENT_FOCUS,
              )}
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Rail navigation */}
          <nav
            aria-label="Quick navigation"
            className="flex flex-1 flex-col items-center gap-1.5 overflow-y-auto px-1.5 py-3"
          >
            {railTiles.map((tile) => {
              const Icon = iconMap[tile.icon];
              const active = isRailActive(tile);
              return (
                <Link
                  key={tile.key}
                  href={tile.target}
                  onClick={() => {
                    setQuery("");
                    onMobileClose?.();
                  }}
                  title={tile.label}
                  aria-label={tile.label}
                  aria-current={active ? "page" : undefined}
                  style={
                    active
                      ? { backgroundColor: ACCENT, color: ON_ACCENT }
                      : { color: "#E9EDF1" }
                  }
                  className={cn(
                    "flex w-full flex-col items-center justify-center gap-1 rounded-lg px-1 py-2 text-[10px] font-medium transition-colors duration-150",
                    ACCENT_FOCUS,
                    active
                      ? "font-semibold hover:brightness-95"
                      : "hover:bg-white/[0.08] hover:text-white",
                  )}
                >
                  <Icon
                    className="h-[19px] w-[19px] shrink-0"
                    style={active ? { color: ON_ACCENT } : { color: "#E9EDF1" }}
                    aria-hidden="true"
                  />
                  <span className="w-full truncate text-center">{tile.label}</span>
                </Link>
              );
            })}
          </nav>

          {/* Rail footer: Gear + user initials */}
          <div className="flex w-full shrink-0 flex-col items-center gap-2 border-t border-[#3A4754] px-1.5 py-3">
            {hasSettingsRoute && (
              <Link
                href="/dashboard/settings"
                onClick={() => {
                  setQuery("");
                  onMobileClose?.();
                }}
                title="Settings"
                aria-label="Settings"
                aria-current={isActive("/dashboard/settings") ? "page" : undefined}
                style={
                  isActive("/dashboard/settings")
                    ? { backgroundColor: ACCENT, color: ON_ACCENT }
                    : { color: "#E9EDF1" }
                }
                className={cn(
                  "flex w-full flex-col items-center justify-center gap-1 rounded-lg px-1 py-2 text-[10px] font-medium transition-colors duration-150",
                  ACCENT_FOCUS,
                  isActive("/dashboard/settings")
                    ? "font-semibold hover:brightness-95"
                    : "hover:bg-white/[0.08] hover:text-white",
                )}
              >
                <Gear
                  className="h-[19px] w-[19px] shrink-0"
                  style={
                    isActive("/dashboard/settings")
                      ? { color: ON_ACCENT }
                      : { color: "#E9EDF1" }
                  }
                  aria-hidden="true"
                />
                <span>Settings</span>
              </Link>
            )}
            {onToggleCollapse && (
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                className={cn(
                  "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-white/70 transition-colors hover:bg-white/[0.08] hover:text-white",
                  ACCENT_FOCUS,
                )}
              >
                {collapsed ? (
                  <PanelLeftOpen className="h-4 w-4" />
                ) : (
                  <PanelLeftClose className="h-4 w-4" />
                )}
              </button>
            )}
          </div>
        </div>

        {/* Module panel — 264px */}
        <div
          style={{ backgroundColor: PANEL_BG }}
          className={cn(
            "relative flex w-[264px] shrink-0 flex-col overflow-hidden",
            collapsed && "lg:hidden",
          )}
        >
          {/* Brand */}
          <div className="flex h-16 shrink-0 items-center justify-between border-b border-[#3A4754] px-4">
            <Link
              href="/dashboard"
              onClick={() => {
                setQuery("");
                onMobileClose?.();
              }}
              className={cn("min-w-0 flex-1 rounded-lg", ACCENT_FOCUS)}
            >
              <span className="block truncate text-[15px] font-bold tracking-tight text-[#E9EDF1]">
                DeskNaija
              </span>
              <span
                className="block text-[10px] font-semibold uppercase tracking-[0.16em]"
                style={{ color: ACCENT_SOFT }}
              >
                Support desk
              </span>
            </Link>
          </div>

          {/* Existing menu search + "/" shortcut */}
          <div className="relative shrink-0 px-3.5 pt-3">
            <div className="relative">
              <MagnifyingGlass
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/60"
                aria-hidden="true"
              />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onSearchKeyDown}
                placeholder="Search menu…"
                aria-label="Search navigation"
                className="h-9 w-full rounded-lg border border-[#3A4754] bg-[#1A232C] pl-9 pr-8 text-xs text-[#E9EDF1] placeholder:text-white/50 transition-colors focus:border-[#A9C3D6]/70 focus:outline-none focus:ring-2 focus:ring-[#315D79]/60"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    searchRef.current?.focus();
                  }}
                  aria-label="Clear menu search"
                  className={cn(
                    "absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-white/70 hover:text-white",
                    ACCENT_FOCUS,
                  )}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : (
                <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-[#3A4754] px-1 py-px font-mono text-[9px] text-white/60 sm:block">
                  /
                </kbd>
              )}
            </div>
          </div>

          {/* Scrollable module list */}
          <nav
            aria-label="Workspace modules"
            className="scrollbar-thin relative flex-1 overflow-y-auto px-3.5 pb-4 pt-2"
          >
            {q && flatMatches.length === 0 ? (
              <div className="px-3 py-8 text-center">
                <p className="text-xs font-medium text-white">No modules found</p>
                <p className="mt-1 text-[11px] text-white/65">
                  Try “tickets”, “SLA” or “settings”.
                </p>
              </div>
            ) : q ? (
              <div className="pt-2">
                <p
                  className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em]"
                  style={{ color: ACCENT_SOFT }}
                >
                  {flatMatches.length} result{flatMatches.length === 1 ? "" : "s"}
                </p>
                <ul className="space-y-0.5">
                  {flatMatches.map((item) => (
                    <NavLink key={item.href} item={item} forceExpanded />
                  ))}
                </ul>
              </div>
            ) : (
              panelGroups.map((group) => (
                <div key={group.title} className="border-t border-[#3A4754] pt-3 first:border-t-0 first:pt-2">
                  <p
                    className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em]"
                    style={{ color: ACCENT_SOFT }}
                  >
                    {group.title}
                  </p>
                  <ul className="space-y-0.5">
                    {group.items.map((item) => (
                      <NavLink key={item.href} item={item} />
                    ))}
                  </ul>
                </div>
              ))
            )}
          </nav>

          {/* User footer: name and email, links to profile */}
          <div className="relative shrink-0 border-t border-[#3A4754] p-3">
            <div className="flex items-center gap-2.5 rounded-xl px-1.5 py-1.5">
              <Link
                href="/dashboard/profile"
                className={cn(
                  "flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-1.5 py-1 transition-colors hover:bg-white/[0.08]",
                  ACCENT_FOCUS,
                )}
                title={`${shownName} (${email}) - ${role}. Open my profile`}
              >
                <span
                  style={showAvatarImage ? undefined : avatarFallbackStyle}
                  className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full text-[10px] font-bold"
                >
                  {showAvatarImage ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={avatarUrl ?? ""}
                      alt=""
                      className="h-full w-full object-cover"
                      onError={() => setAvatarFailed(true)}
                    />
                  ) : (
                    userInitials
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-[#E9EDF1]">
                    {shownName}
                  </span>
                  <span className="block truncate text-[10px] text-[#A9C3D6]/85">
                    {email}
                  </span>
                </span>
              </Link>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
