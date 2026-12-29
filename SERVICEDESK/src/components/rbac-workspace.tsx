"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import {
  RolePermissionPicker,
  type PermissionCatalogueItem,
} from "@/components/role-permission-picker";
import { api } from "@/lib/api-client";
import { cn, initials } from "@/lib/utils";
import {
  ArrowRight,
  Buildings,
  CaretDown,
  CheckCircle,
  CircleNotch,
  ClockCounterClockwise,
  Globe,
  Key,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Power,
  ShieldCheck,
  ShieldStar,
  ShieldWarning,
  Stack,
  Trash,
  UserCircle,
  UserGear,
  UserMinus,
  UserPlus,
  UserSwitch,
  Users,
  WarningCircle,
  X,
} from "@phosphor-icons/react/ssr";

export type RbacRole = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  isActive: boolean;
  permissions: string[];
  assignmentCount: number;
};
export type RbacAssignment = {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  roleId: string;
  roleKey: string;
  roleName: string;
  scopeType: string;
  scopeId: string | null;
  createdAt: string;
};
export type RbacDepartment = {
  id: string;
  name: string;
  isActive: boolean;
};
export type RbacGroup = {
  id: string;
  name: string;
  isActive: boolean;
};
export type RbacMember = {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
};

type RoleSheetState =
  | { mode: "create" }
  | { mode: "edit"; role: RbacRole }
  | null;

type ConfirmAction =
  | { kind: "deactivate"; role: RbacRole }
  | { kind: "delete"; role: RbacRole }
  | { kind: "blocked"; role: RbacRole; intent: "deactivate" | "delete" }
  | { kind: "revoke"; assignment: RbacAssignment };

const SCOPE_OPTIONS = [
  {
    value: "own",
    label: "Own tickets",
    description: "Tickets assigned to this member",
    icon: UserCircle,
  },
  {
    value: "group",
    label: "One group",
    description: "A single support group",
    icon: Users,
  },
  {
    value: "department",
    label: "One department",
    description: "A single department",
    icon: Buildings,
  },
  {
    value: "tenant",
    label: "Whole tenant",
    description: "Every ticket in the workspace",
    icon: Globe,
  },
];

const ROLE_FILTERS = [
  { key: "all", label: "All roles" },
  { key: "system", label: "System" },
  { key: "custom", label: "Custom" },
  { key: "inactive", label: "Inactive" },
] as const;

type RoleFilter = (typeof ROLE_FILTERS)[number]["key"];

function ErrorNotice({
  message,
  onDismiss,
}: {
  message: string;
  onDismiss?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2.5 rounded-xl border border-destructive/25 bg-destructive/[0.07] px-4 py-3 text-sm text-destructive"
    >
      <WarningCircle className="mt-0.5 h-4 w-4 shrink-0" weight="fill" />
      <span className="min-w-0 flex-1">{message}</span>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss error"
          className="rounded p-0.5 text-destructive/75 transition-colors hover:bg-destructive/10 hover:text-destructive"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

export function RbacWorkspace({
  permissions,
  roles,
  assignments,
  permissionCatalogue,
  departments,
  groups,
  activeMembers,
  activeDepartments,
  activeGroups,
}: {
  permissions: { roleManage: boolean; userManage: boolean };
  roles: RbacRole[];
  assignments: RbacAssignment[];
  permissionCatalogue: PermissionCatalogueItem[];
  departments: RbacDepartment[];
  groups: RbacGroup[];
  activeMembers: RbacMember[];
  activeDepartments: RbacDepartment[];
  activeGroups: RbacGroup[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [section, setSection] = useState<"roles" | "assignments">("roles");

  const [roleQuery, setRoleQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
  const [expandedRoleId, setExpandedRoleId] = useState<string | null>(null);

  const [roleSheet, setRoleSheet] = useState<RoleSheetState>(null);
  const [roleDraft, setRoleDraft] = useState({
    name: "",
    description: "",
    permissions: [] as string[],
  });

  const [grantOpen, setGrantOpen] = useState(false);
  const [assignForm, setAssignForm] = useState({
    userId: "",
    roleId: "",
    scopeType: "department",
    scopeId: "",
  });
  const [assignmentQuery, setAssignmentQuery] = useState("");
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(
    null,
  );

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError("");
    try {
      await fn();
      router.refresh();
      return true;
    } catch (e: any) {
      setError(e?.message ?? "Request failed");
      return false;
    } finally {
      setBusy("");
    }
  }

  const activeRoleCount = roles.filter((r) => r.isActive).length;
  const customRoleCount = roles.filter((r) => !r.isSystem).length;
  const assignableRoles = roles.filter(
    (r) => r.isActive && r.key !== "platform_admin",
  );

  const roleFilterCounts = useMemo(() => {
    return {
      all: roles.length,
      system: roles.filter((r) => r.isSystem).length,
      custom: roles.filter((r) => !r.isSystem).length,
      inactive: roles.filter((r) => !r.isActive).length,
    } satisfies Record<RoleFilter, number>;
  }, [roles]);

  const filteredRoles = useMemo(() => {
    const q = roleQuery.trim().toLowerCase();
    return roles.filter((role) => {
      if (roleFilter === "inactive" && role.isActive) return false;
      if (roleFilter === "system" && !role.isSystem) return false;
      if (roleFilter === "custom" && role.isSystem) return false;
      if (!q) return true;
      return `${role.name} ${role.key} ${role.description ?? ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [roles, roleFilter, roleQuery]);

  const filteredAssignments = useMemo(() => {
    const q = assignmentQuery.trim().toLowerCase();
    if (!q) return assignments;
    return assignments.filter((a) =>
      `${a.userName} ${a.userEmail} ${a.roleName} ${a.roleKey} ${a.scopeType}`
        .toLowerCase()
        .includes(q),
    );
  }, [assignments, assignmentQuery]);

  const scopeTargets =
    assignForm.scopeType === "department"
      ? activeDepartments
      : assignForm.scopeType === "group"
        ? activeGroups
        : [];

  function openCreateRole() {
    setError("");
    setRoleDraft({ name: "", description: "", permissions: [] });
    setRoleSheet({ mode: "create" });
  }

  function openEditRole(role: RbacRole) {
    setError("");
    setRoleDraft({
      name: role.name,
      description: role.description ?? "",
      permissions: [...role.permissions],
    });
    setRoleSheet({ mode: "edit", role });
  }

  function closeRoleSheet() {
    if (busy === "role-save") return;
    setRoleSheet(null);
    setError("");
  }

  async function saveRole(e: React.FormEvent) {
    e.preventDefault();
    if (!roleSheet || !roleDraft.name.trim()) return;
    const body = {
      name: roleDraft.name.trim(),
      description: roleDraft.description.trim() || null,
      permissions: roleDraft.permissions,
    };
    const ok = await run("role-save", async () => {
      if (roleSheet.mode === "create") {
        await api("/api/org/roles", { method: "POST", body });
      } else {
        await api(`/api/org/roles/${roleSheet.role.id}`, {
          method: "PATCH",
          body,
        });
      }
    });
    if (ok) setRoleSheet(null);
  }

  function openGrant() {
    setError("");
    setAssignForm({
      userId: "",
      roleId: "",
      scopeType: "department",
      scopeId: "",
    });
    setGrantOpen(true);
  }

  function closeGrant() {
    if (busy === "assign") return;
    setGrantOpen(false);
    setError("");
  }

  async function submitGrant(e: React.FormEvent) {
    e.preventDefault();
    const needsTarget =
      assignForm.scopeType === "department" ||
      assignForm.scopeType === "group";
    const scopeId = needsTarget
      ? assignForm.scopeId || scopeTargets[0]?.id || null
      : null;
    const ok = await run("assign", () =>
      api("/api/org/assignments", {
        method: "POST",
        body: {
          userId: assignForm.userId,
          roleId: assignForm.roleId,
          scopeType: assignForm.scopeType,
          scopeId,
        },
      }),
    );
    if (ok) setGrantOpen(false);
  }

  function requestToggleRole(role: RbacRole) {
    if (!role.isActive) {
      void run("role-active:" + role.id, () =>
        api(`/api/org/roles/${role.id}`, {
          method: "PATCH",
          body: { isActive: true },
        }),
      );
      return;
    }
    if (role.assignmentCount > 0) {
      setConfirmAction({ kind: "blocked", role, intent: "deactivate" });
      return;
    }
    setConfirmAction({ kind: "deactivate", role });
  }

  function requestDeleteRole(role: RbacRole) {
    if (role.assignmentCount > 0) {
      setConfirmAction({ kind: "blocked", role, intent: "delete" });
      return;
    }
    setConfirmAction({ kind: "delete", role });
  }

  async function runConfirm() {
    if (!confirmAction || confirmAction.kind === "blocked") return;
    const action = confirmAction;
    let ok = false;
    if (action.kind === "deactivate") {
      ok = await run("role-active:" + action.role.id, () =>
        api(`/api/org/roles/${action.role.id}`, {
          method: "PATCH",
          body: { isActive: false },
        }),
      );
    } else if (action.kind === "delete") {
      ok = await run("role-del:" + action.role.id, () =>
        api(`/api/org/roles/${action.role.id}`, { method: "DELETE" }),
      );
    } else {
      ok = await run("revoke:" + action.assignment.id, () =>
        api(`/api/org/assignments/${action.assignment.id}`, {
          method: "DELETE",
        }),
      );
    }
    if (ok) setConfirmAction(null);
  }

  function scopeInfo(a: RbacAssignment) {
    const target = a.scopeId
      ? (departments.find((d) => d.id === a.scopeId)?.name ??
        groups.find((g) => g.id === a.scopeId)?.name ??
        a.scopeId)
      : null;
    if (a.scopeType === "tenant")
      return { label: "Whole tenant", icon: Globe };
    if (a.scopeType === "department")
      return { label: target ?? "Department", icon: Buildings };
    if (a.scopeType === "group") return { label: target ?? "Group", icon: Users };
    if (a.scopeType === "own")
      return { label: "Own tickets", icon: UserCircle };
    return { label: a.scopeType, icon: Key };
  }

  const confirmBusy =
    busy.startsWith("role-active:") ||
    busy.startsWith("role-del:") ||
    busy.startsWith("revoke:");

  let confirmTitle = "";
  let confirmDescription = "";
  let confirmLabel = "Confirm";
  let confirmDestructive = false;
  if (confirmAction) {
    if (confirmAction.kind === "deactivate") {
      confirmTitle = `Deactivate ${confirmAction.role.name}?`;
      confirmDescription =
        "Members with this role will immediately lose the permissions it bundles until it is reactivated. The role and its history stay available.";
      confirmLabel = "Deactivate role";
    } else if (confirmAction.kind === "delete") {
      confirmTitle = `Delete ${confirmAction.role.name}?`;
      confirmDescription =
        "This removes the role's permission bundle and deactivates it. Ticket history and audit records remain intact.";
      confirmLabel = "Delete role";
      confirmDestructive = true;
    } else if (confirmAction.kind === "blocked") {
      confirmTitle =
        confirmAction.intent === "deactivate"
          ? `${confirmAction.role.name} is still assigned`
          : `${confirmAction.role.name} still has assignments`;
      confirmDescription = `This role has ${confirmAction.role.assignmentCount} active assignment${
        confirmAction.role.assignmentCount === 1 ? "" : "s"
      }. Revoke them first, then ${
        confirmAction.intent === "deactivate" ? "deactivate" : "delete"
      } the role.`;
      confirmLabel = "View assignments";
    } else {
      confirmTitle = `Revoke ${confirmAction.assignment.roleName}?`;
      confirmDescription = `${confirmAction.assignment.userName} will lose the permissions bundled with this role at its current scope (${scopeInfo(confirmAction.assignment).label}).`;
      confirmLabel = "Revoke assignment";
      confirmDestructive = true;
    }
  }

  return (
    <div className="space-y-5">
      {/* Hero overview */}
      <section className="relative overflow-hidden rounded-2xl border border-border bg-card p-5 shadow-xs sm:p-6">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-28 h-72 w-72 rounded-full bg-primary/[0.08] blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-32 right-32 h-56 w-56 rounded-full bg-[hsl(var(--sidebar-muted)/0.22)] blur-3xl"
        />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-sm">
              <ShieldCheck className="h-6 w-6" weight="duotone" />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-primary">
                Access control
              </p>
              <h2 className="mt-1 font-display text-[1.65rem] leading-tight tracking-[-0.015em] text-foreground">
                Roles &amp; permissions
              </h2>
              <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted-foreground">
                Shape exactly what each role can see and do. Every role —
                including system defaults — can be edited, deactivated or
                replaced, while scoped assignments keep access explicit.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
            {permissions.userManage && (
              <Button variant="outline" asChild>
                <Link href="/dashboard/agents">
                  <Stack className="h-4 w-4" /> Agent module access
                </Link>
              </Button>
            )}
            {permissions.roleManage && (
              <Button onClick={openCreateRole}>
                <Plus className="h-4 w-4" /> New role
              </Button>
            )}
          </div>
        </div>

        <div className="relative mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            {
              label: "Total roles",
              value: roles.length,
              hint: `${customRoleCount} custom`,
              icon: ShieldStar,
            },
            {
              label: "Active roles",
              value: activeRoleCount,
              hint: `of ${roles.length} roles`,
              icon: CheckCircle,
            },
            {
              label: "Assignments",
              value: assignments.length,
              hint: "scoped grants",
              icon: UserSwitch,
            },
            {
              label: "Permissions",
              value: permissionCatalogue.length,
              hint: "in catalogue",
              icon: Key,
            },
          ].map((stat) => (
            <div
              key={stat.label}
              className="flex items-center gap-3 rounded-xl border border-border/80 bg-background/60 p-3.5 backdrop-blur"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <stat.icon className="h-[18px] w-[18px]" weight="duotone" />
              </span>
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                  {stat.label}
                </p>
                <p className="mt-0.5 flex items-baseline gap-1.5">
                  <span className="text-xl font-semibold tabular-nums leading-none text-foreground">
                    {stat.value}
                  </span>
                  <span className="truncate text-[11px] text-muted-foreground">
                    {stat.hint}
                  </span>
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {error && !roleSheet && !grantOpen && (
        <ErrorNotice message={error} onDismiss={() => setError("")} />
      )}

      {/* Section switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Roles and assignments"
          className="inline-flex rounded-xl border border-border bg-card p-1 shadow-xs"
        >
          {(
            [
              {
                key: "roles" as const,
                label: "Roles",
                count: roles.length,
                icon: ShieldStar,
              },
              {
                key: "assignments" as const,
                label: "Assignments",
                count: assignments.length,
                icon: UserSwitch,
              },
            ] as const
          ).map((item) => {
            const active = section === item.key;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setSection(item.key);
                  setError("");
                }}
                className={cn(
                  "inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
                  active
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                )}
              >
                <item.icon className="h-3.5 w-3.5" />
                {item.label}
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums",
                    active
                      ? "bg-primary-foreground/20 text-primary-foreground"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>
        <p className="text-xs text-muted-foreground">
          {section === "roles"
            ? "Edit a role to change its bundled permissions."
            : "Each assignment applies a role at one scope."}
        </p>
      </div>

      {section === "roles" && (
        <div className="space-y-4">
          {/* Filters */}
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3 shadow-xs sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-xs">
              <MagnifyingGlass
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="search"
                value={roleQuery}
                onChange={(e) => setRoleQuery(e.target.value)}
                placeholder="Search roles..."
                aria-label="Search roles"
                className="h-9 w-full rounded-lg border border-input bg-card pl-9 pr-8 text-sm text-foreground shadow-xs outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground/65 hover:border-foreground/25 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25"
              />
              {roleQuery && (
                <button
                  type="button"
                  onClick={() => setRoleQuery("")}
                  aria-label="Clear role search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ROLE_FILTERS.map((filter) => (
                <button
                  key={filter.key}
                  type="button"
                  onClick={() => setRoleFilter(filter.key)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                    roleFilter === filter.key
                      ? "border-primary/30 bg-primary/10 text-primary"
                      : "border-border bg-card text-muted-foreground hover:border-foreground/20 hover:bg-muted/60 hover:text-foreground",
                  )}
                >
                  {filter.label}
                  <span className="tabular-nums opacity-70">
                    {roleFilterCounts[filter.key]}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {filteredRoles.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border bg-card px-6 py-14 text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                <ShieldStar className="h-5 w-5" />
              </span>
              <p className="text-sm font-medium text-foreground">
                No roles match these filters
              </p>
              <p className="max-w-sm text-xs text-muted-foreground">
                Try a different search term or clear the filter to see every
                role in the workspace.
              </p>
              <Button
                size="sm"
                variant="outline"
                className="mt-2"
                onClick={() => {
                  setRoleQuery("");
                  setRoleFilter("all");
                }}
              >
                Clear filters
              </Button>
            </div>
          ) : (
            <div className="grid items-start gap-4 md:grid-cols-2 2xl:grid-cols-3">
              {filteredRoles.map((role) => {
                const expanded = expandedRoleId === role.id;
                const preview = expanded
                  ? role.permissions
                  : role.permissions.slice(0, 4);
                const hiddenCount = role.permissions.length - preview.length;
                return (
                  <article
                    key={role.id}
                    className={cn(
                      "flex flex-col rounded-2xl border bg-card p-4 shadow-xs transition-all hover:shadow-md",
                      !role.isActive && "border-dashed bg-muted/20 opacity-80",
                      role.isActive && "border-border hover:border-primary/25",
                    )}
                  >
                    <div className="flex items-start gap-3">
                      <span
                        className={cn(
                          "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl",
                          role.isSystem
                            ? "bg-primary/10 text-primary"
                            : "bg-muted text-foreground",
                        )}
                      >
                        {role.isSystem ? (
                          <ShieldStar className="h-5 w-5" weight="duotone" />
                        ) : (
                          <UserGear className="h-5 w-5" weight="duotone" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <h3 className="truncate text-sm font-semibold text-foreground">
                            {role.name}
                          </h3>
                          {role.isSystem && (
                            <span className="rounded-full border border-status-open/20 bg-status-open-soft px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.05em] text-status-open">
                              System
                            </span>
                          )}
                          {!role.isSystem && (
                            <span className="rounded-full border border-border bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
                              Custom
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                            {role.key}
                          </code>
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 text-[10.5px] font-medium",
                              role.isActive
                                ? "text-success"
                                : "text-muted-foreground",
                            )}
                          >
                            <span
                              className={cn(
                                "h-1.5 w-1.5 rounded-full",
                                role.isActive ? "bg-success" : "bg-border",
                              )}
                            />
                            {role.isActive ? "Active" : "Inactive"}
                          </span>
                        </div>
                      </div>
                    </div>

                    <p className="mt-3 line-clamp-2 min-h-[2.25rem] text-xs leading-relaxed text-muted-foreground">
                      {role.description || "No description provided."}
                    </p>

                    <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1 rounded-full bg-muted/70 px-2 py-1">
                        <Key className="h-3 w-3" />
                        {role.permissions.length} permission
                        {role.permissions.length === 1 ? "" : "s"}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-muted/70 px-2 py-1">
                        <Users className="h-3 w-3" />
                        {role.assignmentCount} assigned
                      </span>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-1">
                      {preview.map((code) => (
                        <code
                          key={code}
                          className="rounded-md bg-primary/[0.07] px-1.5 py-0.5 font-mono text-[10px] text-primary"
                        >
                          {code}
                        </code>
                      ))}
                      {hiddenCount > 0 && (
                        <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                          +{hiddenCount} more
                        </span>
                      )}
                      {role.permissions.length === 0 && (
                        <span className="text-[11px] text-muted-foreground">
                          No permissions (deny by default).
                        </span>
                      )}
                    </div>

                    <div className="mt-4 flex items-center justify-between gap-2 border-t border-divider pt-3">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedRoleId(expanded ? null : role.id)
                        }
                        className="inline-flex items-center gap-1 text-[11.5px] font-medium text-primary transition-colors hover:text-primary-strong"
                      >
                        {expanded ? "Hide permissions" : "View permissions"}
                        <CaretDown
                          className={cn(
                            "h-3.5 w-3.5 transition-transform",
                            expanded && "rotate-180",
                          )}
                        />
                      </button>
                      {permissions.roleManage && (
                        <div className="flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8"
                            onClick={() => openEditRole(role)}
                          >
                            <PencilSimple className="h-3.5 w-3.5" /> Edit
                          </Button>
                          <button
                            type="button"
                            onClick={() => requestToggleRole(role)}
                            disabled={busy === "role-active:" + role.id}
                            title={
                              role.isActive
                                ? "Deactivate role"
                                : "Reactivate role"
                            }
                            aria-label={
                              role.isActive
                                ? `Deactivate ${role.name}`
                                : `Reactivate ${role.name}`
                            }
                            className="flex h-8 w-8 items-center justify-center rounded-md border border-input bg-card text-muted-foreground shadow-xs transition-colors hover:border-foreground/25 hover:bg-accent hover:text-foreground disabled:opacity-50"
                          >
                            {busy === "role-active:" + role.id ? (
                              <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Power className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => requestDeleteRole(role)}
                            disabled={busy === "role-del:" + role.id}
                            title="Delete role"
                            aria-label={`Delete ${role.name}`}
                            className="flex h-8 w-8 items-center justify-center rounded-md border border-input bg-card text-muted-foreground shadow-xs transition-colors hover:border-destructive/30 hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                          >
                            {busy === "role-del:" + role.id ? (
                              <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {section === "assignments" && (
        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
          <div className="flex flex-col gap-3 border-b border-divider p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-sm font-semibold text-foreground">
                Role assignments
              </h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Each assignment bundles a role&apos;s permissions at one scope:
                own tickets, a group, a department, or the whole tenant.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-56">
                <MagnifyingGlass
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={assignmentQuery}
                  onChange={(e) => setAssignmentQuery(e.target.value)}
                  placeholder="Search assignments..."
                  aria-label="Search assignments"
                  className="h-9 w-full rounded-lg border border-input bg-card pl-9 pr-3 text-sm text-foreground shadow-xs outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground/65 hover:border-foreground/25 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25"
                />
              </div>
              {permissions.roleManage && (
                <Button size="sm" className="h-9" onClick={openGrant}>
                  <UserPlus className="h-4 w-4" /> Grant assignment
                </Button>
              )}
            </div>
          </div>

          {filteredAssignments.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                <UserSwitch className="h-5 w-5" />
              </span>
              <p className="text-sm font-medium text-foreground">
                {assignments.length === 0
                  ? "No assignments yet"
                  : "No assignments match your search"}
              </p>
              <p className="max-w-sm text-xs text-muted-foreground">
                {assignments.length === 0
                  ? "Grant a role to a team member to give them scoped access."
                  : "Try a different member, role or scope."}
              </p>
              {assignments.length === 0 && permissions.roleManage && (
                <Button size="sm" variant="outline" className="mt-2" onClick={openGrant}>
                  <UserPlus className="h-3.5 w-3.5" /> Grant assignment
                </Button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-divider">
              {filteredAssignments.map((a) => {
                const scope = scopeInfo(a);
                const ScopeIcon = scope.icon;
                return (
                  <div
                    key={a.id}
                    className="flex flex-col gap-3 px-4 py-3.5 transition-colors hover:bg-muted/25 sm:flex-row sm:items-center"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary ring-1 ring-primary/10">
                        {initials(a.userName)}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">
                          {a.userName}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {a.userEmail}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-primary/15 bg-primary/[0.06] px-2.5 py-1.5 text-xs font-medium text-primary">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        {a.roleName}
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/50 px-2.5 py-1.5 text-xs text-foreground">
                        <ScopeIcon className="h-3.5 w-3.5 text-muted-foreground" />
                        {scope.label}
                      </span>
                      <span
                        className="hidden items-center gap-1 text-[11px] text-muted-foreground lg:inline-flex"
                        title={new Date(a.createdAt).toLocaleString()}
                      >
                        <ClockCounterClockwise className="h-3.5 w-3.5" />
                        {new Date(a.createdAt).toLocaleDateString(undefined, {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        })}
                      </span>
                      {permissions.roleManage && (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmAction({ kind: "revoke", assignment: a })
                          }
                          disabled={busy === "revoke:" + a.id}
                          title="Revoke assignment"
                          aria-label={`Revoke ${a.userName}'s ${a.roleName} assignment`}
                          className="flex h-8 w-8 items-center justify-center rounded-md border border-input bg-card text-muted-foreground shadow-xs transition-colors hover:border-destructive/30 hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                        >
                          {busy === "revoke:" + a.id ? (
                            <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <UserMinus className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Role create/edit sheet */}
      <Sheet
        open={!!roleSheet}
        onOpenChange={(open) => {
          if (!open) closeRoleSheet();
        }}
      >
        <SheetContent
          className="md:max-w-[780px]"
          title={roleSheet?.mode === "edit" ? "Edit role" : "Create a role"}
          description={
            roleSheet?.mode === "edit"
              ? "Update the role's identity and choose the exact permissions it bundles."
              : "Name the role and choose the permissions it should bundle. You cannot grant permissions you do not hold."
          }
        >
          {roleSheet && (
            <form onSubmit={saveRole} className="flex min-h-full flex-col">
              <div className="space-y-5">
                {roleSheet.mode === "edit" && (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted/30 px-3.5 py-2.5 text-xs text-muted-foreground">
                    <ShieldCheck className="h-4 w-4 text-primary" />
                    <span>
                      {roleSheet.role.isSystem
                        ? "System role — your customisations are preserved."
                        : "Custom role"}
                    </span>
                    <code className="rounded bg-card px-1.5 py-0.5 font-mono text-[10.5px] text-foreground ring-1 ring-border">
                      {roleSheet.role.key}
                    </code>
                    <span className="ml-auto inline-flex items-center gap-1">
                      <Users className="h-3.5 w-3.5" />
                      {roleSheet.role.assignmentCount} assigned
                    </span>
                  </div>
                )}

                {error && (
                  <ErrorNotice message={error} onDismiss={() => setError("")} />
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="role-sheet-name">Role name</Label>
                    <Input
                      id="role-sheet-name"
                      value={roleDraft.name}
                      onChange={(e) =>
                        setRoleDraft({ ...roleDraft, name: e.target.value })
                      }
                      placeholder="Billing supervisor"
                      disabled={busy === "role-save"}
                      autoFocus
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="role-sheet-desc">Description</Label>
                    <Input
                      id="role-sheet-desc"
                      value={roleDraft.description}
                      onChange={(e) =>
                        setRoleDraft({
                          ...roleDraft,
                          description: e.target.value,
                        })
                      }
                      placeholder="What this role is responsible for"
                      disabled={busy === "role-save"}
                    />
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label>Permissions</Label>
                    <span className="text-xs text-muted-foreground">
                      <span className="font-semibold tabular-nums text-foreground">
                        {roleDraft.permissions.length}
                      </span>{" "}
                      selected
                    </span>
                  </div>
                  <RolePermissionPicker
                    catalogue={permissionCatalogue}
                    value={roleDraft.permissions}
                    onChange={(next) =>
                      setRoleDraft({ ...roleDraft, permissions: next })
                    }
                    disabled={busy === "role-save"}
                  />
                </div>
              </div>

              <div className="sticky bottom-0 -mx-5 -mb-5 mt-auto flex flex-col-reverse gap-2 border-t border-divider bg-card/95 px-5 py-4 backdrop-blur sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-muted-foreground">
                  Changes apply immediately to every member assigned this role.
                </p>
                <div className="flex items-center justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={closeRoleSheet}
                    disabled={busy === "role-save"}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={busy === "role-save" || !roleDraft.name.trim()}
                  >
                    {busy === "role-save" && (
                      <CircleNotch className="h-4 w-4 animate-spin" />
                    )}
                    {roleSheet.mode === "edit" ? "Save changes" : "Create role"}
                  </Button>
                </div>
              </div>
            </form>
          )}
        </SheetContent>
      </Sheet>

      {/* Grant assignment sheet */}
      <Sheet
        open={grantOpen}
        onOpenChange={(open) => {
          if (!open) closeGrant();
        }}
      >
        <SheetContent
          className="md:max-w-[620px]"
          title="Grant an assignment"
          description="Bundle a role's permissions for one member at a specific scope. You can only grant permissions and scopes you hold yourself."
        >
          <form onSubmit={submitGrant} className="flex min-h-full flex-col">
            <div className="space-y-5">
              {error && (
                <ErrorNotice message={error} onDismiss={() => setError("")} />
              )}

              <div className="space-y-1.5">
                <Label htmlFor="grant-user">Member</Label>
                <Select
                  id="grant-user"
                  value={assignForm.userId}
                  onChange={(e) =>
                    setAssignForm({ ...assignForm, userId: e.target.value })
                  }
                  className="h-10"
                  disabled={busy === "assign"}
                  required
                >
                  <option value="">Choose a member...</option>
                  {activeMembers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} — {m.email}
                    </option>
                  ))}
                </Select>
              </div>

              <fieldset className="min-w-0 space-y-2">
                <legend className="text-sm font-medium leading-none text-foreground">
                  Role
                </legend>
                {assignableRoles.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border bg-muted/20 px-3 py-4 text-xs text-muted-foreground">
                    No active roles are available to assign.
                  </p>
                ) : (
                  <div className="max-h-64 space-y-1.5 overflow-y-auto rounded-xl border border-border bg-muted/20 p-2">
                    {assignableRoles.map((r) => {
                      const selected = assignForm.roleId === r.id;
                      return (
                        <button
                          key={r.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          disabled={busy === "assign"}
                          onClick={() =>
                            setAssignForm({ ...assignForm, roleId: r.id })
                          }
                          className={cn(
                            "flex w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35",
                            selected
                              ? "border-primary/35 bg-primary/[0.055] shadow-xs"
                              : "border-transparent hover:border-border hover:bg-card",
                          )}
                        >
                          <span
                            className={cn(
                              "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors",
                              selected
                                ? "border-primary bg-primary"
                                : "border-input bg-card",
                            )}
                          >
                            {selected && (
                              <span className="h-1.5 w-1.5 rounded-full bg-primary-foreground" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-medium text-foreground">
                                {r.name}
                              </span>
                              {r.isSystem && (
                                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
                                  System
                                </span>
                              )}
                            </span>
                            <span className="mt-0.5 block truncate text-[11.5px] text-muted-foreground">
                              {r.description || r.key}
                            </span>
                          </span>
                          <span className="shrink-0 rounded-full bg-card px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground ring-1 ring-border">
                            {r.permissions.length} perms
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </fieldset>

              <fieldset className="min-w-0 space-y-2">
                <legend className="text-sm font-medium leading-none text-foreground">
                  Scope
                </legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {SCOPE_OPTIONS.map((option) => {
                    const selected = assignForm.scopeType === option.value;
                    const Icon = option.icon;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={busy === "assign"}
                        onClick={() =>
                          setAssignForm({
                            ...assignForm,
                            scopeType: option.value,
                            scopeId: "",
                          })
                        }
                        className={cn(
                          "flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35",
                          selected
                            ? "border-primary/35 bg-primary/[0.055] shadow-xs"
                            : "border-border bg-card hover:border-primary/25 hover:bg-muted/30",
                        )}
                      >
                        <span
                          className={cn(
                            "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
                            selected
                              ? "bg-primary text-primary-foreground"
                              : "bg-muted text-muted-foreground",
                          )}
                        >
                          <Icon className="h-4 w-4" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold text-foreground">
                            {option.label}
                          </span>
                          <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">
                            {option.description}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              {scopeTargets.length > 0 && (
                <div className="space-y-1.5">
                  <Label htmlFor="grant-target">
                    {assignForm.scopeType === "department"
                      ? "Department"
                      : "Group"}
                  </Label>
                  <Select
                    id="grant-target"
                    value={assignForm.scopeId || scopeTargets[0]?.id || ""}
                    onChange={(e) =>
                      setAssignForm({ ...assignForm, scopeId: e.target.value })
                    }
                    className="h-10"
                    disabled={busy === "assign"}
                  >
                    {scopeTargets.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
            </div>

            <div className="sticky bottom-0 -mx-5 -mb-5 mt-auto flex items-center justify-end gap-2 border-t border-divider bg-card/95 px-5 py-4 backdrop-blur">
              <Button
                type="button"
                variant="ghost"
                onClick={closeGrant}
                disabled={busy === "assign"}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  busy === "assign" ||
                  !assignForm.userId ||
                  !assignForm.roleId
                }
              >
                {busy === "assign" && (
                  <CircleNotch className="h-4 w-4 animate-spin" />
                )}
                Grant assignment
              </Button>
            </div>
          </form>
        </SheetContent>
      </Sheet>

      {/* Confirm dialog */}
      <Dialog
        open={!!confirmAction}
        onOpenChange={(open) => {
          if (!open && !confirmBusy) setConfirmAction(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <span
              className={cn(
                "mb-1 flex h-11 w-11 items-center justify-center rounded-xl",
                confirmAction?.kind === "blocked"
                  ? "bg-warning/15 text-warning"
                  : confirmDestructive
                    ? "bg-destructive/10 text-destructive"
                    : "bg-primary/10 text-primary",
              )}
            >
              {confirmAction?.kind === "blocked" ? (
                <ShieldWarning className="h-5 w-5" weight="duotone" />
              ) : confirmDestructive ? (
                <Trash className="h-5 w-5" weight="duotone" />
              ) : (
                <Power className="h-5 w-5" weight="duotone" />
              )}
            </span>
            <DialogTitle>{confirmTitle}</DialogTitle>
            <DialogDescription>{confirmDescription}</DialogDescription>
          </DialogHeader>

          {confirmAction?.kind === "blocked" && (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-border bg-muted/30 px-3.5 py-3 text-xs text-muted-foreground">
              <Users className="mt-0.5 h-4 w-4 shrink-0 text-foreground" />
              <span>
                <span className="font-semibold text-foreground">
                  {confirmAction.role.name}
                </span>{" "}
                currently has{" "}
                <span className="font-semibold text-foreground">
                  {confirmAction.role.assignmentCount}
                </span>{" "}
                active assignment
                {confirmAction.role.assignmentCount === 1 ? "" : "s"}. Open the
                Assignments tab to revoke them.
              </span>
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setConfirmAction(null)}
              disabled={confirmBusy}
            >
              Cancel
            </Button>
            {confirmAction?.kind === "blocked" ? (
              <Button
                type="button"
                onClick={() => {
                  setSection("assignments");
                  setConfirmAction(null);
                }}
              >
                View assignments <ArrowRight className="h-4 w-4" />
              </Button>
            ) : (
              <Button
                type="button"
                variant={confirmDestructive ? "destructive" : "default"}
                onClick={() => void runConfirm()}
                disabled={confirmBusy}
              >
                {confirmBusy && (
                  <CircleNotch className="h-4 w-4 animate-spin" />
                )}
                {confirmLabel}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
