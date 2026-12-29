"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import {
  Buildings,
  Users,
  ShieldCheck,
  ClockCounterClockwise,
  Plus,
  CircleNotch,
  Lock,
  Power,
  Trash,
  ClipboardText,
} from "@phosphor-icons/react/ssr";
import { PageHeader } from "@/components/page-header";
import { RbacWorkspace } from "@/components/rbac-workspace";

type Department = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  isRestricted: boolean;
  isActive: boolean;
  memberCount: number;
  groupCount: number;
  ticketCount: number;
};
type Group = {
  id: string;
  name: string;
  description: string | null;
  departmentId: string | null;
  departmentName: string | null;
  isActive: boolean;
  memberIds: string[];
  ticketCount: number;
};
type Member = {
  id: string;
  name: string;
  email: string;
  role: string;
  title: string | null;
  availability: string;
  isActive: boolean;
  deactivatedAt: string | null;
};
type Role = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  isActive: boolean;
  permissions: string[];
  assignmentCount: number;
};
type Assignment = {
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
type AuditEntry = {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorName: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
};
type TicketType = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  color: string;
  isActive: boolean;
  departmentId: string | null;
  position: number;
};
type CustomField = {
  id: string;
  name: string;
  slug: string;
  fieldType: string;
  options: Array<{ value: string; label?: string } | string>;
  helpText: string | null;
  isRequired: boolean;
  isActive: boolean;
  departmentId: string | null;
  position: number;
};
type Perms = {
  departmentView: boolean;
  departmentManage: boolean;
  canCreateDepartment: boolean;
  groupView: boolean;
  groupManage: boolean;
  userView: boolean;
  userManage: boolean;
  roleView: boolean;
  roleManage: boolean;
  auditView: boolean;
  taxonomyEnabled: boolean;
  canManageFields: boolean;
};

type Props = {
  permissions: Perms;
  currentUserId: string;
  departments: Department[];
  departmentMembers: Record<string, string[]>;
  groups: Group[];
  members: Member[];
  roles: Role[];
  assignments: Assignment[];
  permissionCatalogue: {
    code: string;
    category: string;
    description: string;
  }[];
  audit: AuditEntry[];
  ticketTypes: TicketType[];
  customFields: CustomField[];
};

type TabKey =
  "departments" | "groups" | "roles" | "taxonomy" | "audit";

export function OrganisationManager(props: Props) {
  const { permissions: p } = props;
  const router = useRouter();
  const tabs = useMemo(() => {
    const list: { key: TabKey; label: string; icon: any; count?: number }[] =
      [];
    if (p.departmentView)
      list.push({
        key: "departments",
        label: "Departments",
        icon: Buildings,
        count: props.departments.length,
      });
    if (p.groupView)
      list.push({
        key: "groups",
        label: "Groups",
        icon: Users,
        count: props.groups.length,
      });
    if (p.roleView)
      list.push({
        key: "roles",
        label: "Roles & access",
        icon: ShieldCheck,
        count: props.roles.length,
      });
    if (p.taxonomyEnabled)
      list.push({
        key: "taxonomy",
        label: "Ticket setup",
        icon: ClipboardText,
        count: props.ticketTypes.length + props.customFields.length,
      });
    if (p.auditView)
      list.push({
        key: "audit",
        label: "Audit log",
        icon: ClockCounterClockwise,
        count: props.audit.length,
      });
    return list;
  }, [p, props.audit, props.customFields, props.departments, props.groups, props.roles, props.ticketTypes]);
  const [tab, setTab] = useState<TabKey>(tabs[0]?.key ?? "departments");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError("");
    try {
      await fn();
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Request failed");
    } finally {
      setBusy("");
    }
  }

  const activeMembers = props.members.filter((m) => m.isActive);
  const activeDepartments = props.departments.filter((d) => d.isActive);
  const activeGroups = props.groups.filter((g) => g.isActive);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Organisation"
        subtitle="Departments, support groups, roles and the audit trail. Nothing with ticket history is ever deleted."
        icon={<Buildings className="h-5 w-5" />}
      />

      <div
        className="scrollbar-thin -mx-1 flex gap-1 overflow-x-auto rounded-xl border border-border/70 bg-card p-1"
        role="tablist"
        aria-label="Organisation sections"
      >
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => {
              setTab(t.key);
              setError("");
            }}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
              tab === t.key
                ? "bg-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            <t.icon className="h-4 w-4" /> {t.label}
            {typeof t.count === "number" && (
              <span
                className={cn(
                  "ml-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums leading-none",
                  tab === t.key
                    ? "bg-primary-foreground/20 text-primary-foreground"
                    : "bg-muted text-muted-foreground",
                )}
              >
                {t.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {error && (
        <div
          className="rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
          role="alert"
        >
          {error}
        </div>
      )}

      {tab === "departments" && p.departmentView && (
        <DepartmentsTab
          {...props}
          busy={busy}
          run={run}
          activeMembers={activeMembers}
        />
      )}
      {tab === "groups" && p.groupView && (
        <GroupsTab
          {...props}
          busy={busy}
          run={run}
          activeMembers={activeMembers}
          activeDepartments={activeDepartments}
        />
      )}
      {tab === "roles" && p.roleView && (
        <RbacWorkspace
          permissions={p}
          roles={props.roles}
          assignments={props.assignments}
          permissionCatalogue={props.permissionCatalogue}
          departments={props.departments}
          groups={props.groups}
          activeMembers={activeMembers}
          activeDepartments={activeDepartments}
          activeGroups={activeGroups}
        />
      )}
      {tab === "taxonomy" && p.taxonomyEnabled && (
        <TaxonomyTab
          {...props}
          busy={busy}
          run={run}
          activeDepartments={activeDepartments}
        />
      )}
      {tab === "audit" && p.auditView && <AuditTab audit={props.audit} />}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Departments */
/* -------------------------------------------------------------------------- */

function DepartmentsTab({
  departments,
  departmentMembers,
  members,
  permissions,
  busy,
  run,
  activeMembers,
}: Props & {
  busy: string;
  run: (k: string, fn: () => Promise<unknown>) => Promise<void>;
  activeMembers: Member[];
}) {
  const [form, setForm] = useState({
    name: "",
    description: "",
    isRestricted: false,
  });
  const [editing, setEditing] = useState<string | null>(null);
  const [edit, setEdit] = useState({
    name: "",
    description: "",
    isRestricted: false,
  });

  return (
    <div className="grid gap-6 xl:grid-cols-3">
      <div className="space-y-4 xl:col-span-2">
        {departments.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No departments visible to you.
          </p>
        )}
        {departments.map((d) => {
          const memberIds = departmentMembers[d.id] ?? [];
          const isEditing = editing === d.id;
          return (
            <Card key={d.id} className={cn(!d.isActive && "opacity-70")}>
              <CardContent className="space-y-3 p-5">
                {isEditing ? (
                  <div className="space-y-3">
                    <Input
                      value={edit.name}
                      onChange={(e) =>
                        setEdit({ ...edit, name: e.target.value })
                      }
                      aria-label="Department name"
                    />
                    <Input
                      value={edit.description}
                      onChange={(e) =>
                        setEdit({ ...edit, description: e.target.value })
                      }
                      placeholder="Description"
                      aria-label="Department description"
                    />
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={edit.isRestricted}
                        onChange={(e) =>
                          setEdit({ ...edit, isRestricted: e.target.checked })
                        }
                      />
                      Restricted (visible only to members and the requester)
                    </label>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        disabled={busy === d.id}
                        onClick={() =>
                          run(d.id, async () => {
                            await api(`/api/org/departments/${d.id}`, {
                              method: "PATCH",
                              body: {
                                name: edit.name,
                                description: edit.description || null,
                                isRestricted: edit.isRestricted,
                              },
                            });
                            setEditing(null);
                          })
                        }
                      >
                        {busy === d.id && (
                          <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                        )}{" "}
                        Save
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setEditing(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="flex items-center gap-2 font-medium">
                        {d.name}
                        {d.isRestricted && (
                          <Badge variant="warning">
                            <Lock className="mr-1 h-3 w-3" /> Restricted
                          </Badge>
                        )}
                        {!d.isActive && (
                          <Badge variant="secondary">Inactive</Badge>
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {d.description || "No description"}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {d.memberCount} members · {d.groupCount} active groups ·{" "}
                        {d.ticketCount} tickets
                      </p>
                    </div>
                    {permissions.departmentManage && (
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditing(d.id);
                            setEdit({
                              name: d.name,
                              description: d.description ?? "",
                              isRestricted: d.isRestricted,
                            });
                          }}
                        >
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy === d.id + ":active"}
                          onClick={() =>
                            run(d.id + ":active", () =>
                              api(`/api/org/departments/${d.id}`, {
                                method: "PATCH",
                                body: { isActive: !d.isActive },
                              }),
                            )
                          }
                        >
                          <Power className="h-3.5 w-3.5" />{" "}
                          {d.isActive ? "Deactivate" : "Reactivate"}
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                {permissions.userManage && (
                  <div>
                    <p className="mb-2 text-xs font-medium text-muted-foreground">
                      Members ({memberIds.length})
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {activeMembers.map((m) => {
                        const member = memberIds.includes(m.id);
                        return (
                          <button
                            key={m.id}
                            disabled={busy === d.id + ":members"}
                            onClick={() =>
                              run(d.id + ":members", () =>
                                api(`/api/org/departments/${d.id}/members`, {
                                  method: "PUT",
                                  body: {
                                    userIds: member
                                      ? memberIds.filter((x) => x !== m.id)
                                      : [...memberIds, m.id],
                                  },
                                }),
                              )
                            }
                            className={cn(
                              "rounded border px-2.5 py-1 text-xs font-medium transition",
                              member
                                ? "border-primary bg-primary/10 text-primary"
                                : "border-border text-muted-foreground hover:border-input",
                            )}
                          >
                            {member ? "✓" : "+"}
                            {m.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {permissions.canCreateDepartment && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Plus className="h-4 w-4" /> New department
            </CardTitle>
            <CardDescription>
              Departments own tickets, groups, SLAs, categories and canned
              replies.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                run("create-dept", async () => {
                  await api("/api/org/departments", {
                    method: "POST",
                    body: {
                      name: form.name,
                      description: form.description || null,
                      isRestricted: form.isRestricted,
                    },
                  });
                  setForm({ name: "", description: "", isRestricted: false });
                });
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="dept-name">Name</Label>
                <Input
                  id="dept-name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Human Resources"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="dept-desc">Description</Label>
                <Input
                  id="dept-desc"
                  value={form.description}
                  onChange={(e) =>
                    setForm({ ...form, description: e.target.value })
                  }
                  placeholder="Employee relations and HR queries"
                />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.isRestricted}
                  onChange={(e) =>
                    setForm({ ...form, isRestricted: e.target.checked })
                  }
                />
                Restricted department
              </label>
              <Button
                type="submit"
                className="w-full"
                disabled={busy === "create-dept"}
              >
                {busy === "create-dept" && (
                  <CircleNotch className="h-4 w-4 animate-spin" />
                )}{" "}
                Create department
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Groups */
/* -------------------------------------------------------------------------- */

function GroupsTab({
  groups,
  departments,
  permissions,
  busy,
  run,
  activeMembers,
  activeDepartments,
}: Props & {
  busy: string;
  run: (k: string, fn: () => Promise<unknown>) => Promise<void>;
  activeMembers: Member[];
  activeDepartments: Department[];
}) {
  const defaultDept = activeDepartments[0]?.id ?? "";
  const [form, setForm] = useState({
    name: "",
    description: "",
    departmentId: "",
  });

  return (
    <div className="grid gap-6 xl:grid-cols-3">
      <div className="space-y-4 xl:col-span-2">
        {groups.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No groups visible to you.
          </p>
        )}
        {groups.map((g) => (
          <Card key={g.id} className={cn(!g.isActive && "opacity-70")}>
            <CardContent className="space-y-3 p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-medium">
                    {g.name}{" "}
                    {!g.isActive && <Badge variant="secondary">Inactive</Badge>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {g.departmentName ?? "No department"}
                    {g.description ? ` · ${g.description}` : ""} ·{" "}
                    {g.ticketCount} tickets
                  </p>
                </div>
                {permissions.groupManage && (
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy === g.id + ":active"}
                      onClick={() =>
                        run(g.id + ":active", () =>
                          api(`/api/org/groups/${g.id}`, {
                            method: "PATCH",
                            body: { isActive: !g.isActive },
                          }),
                        )
                      }
                    >
                      <Power className="h-3.5 w-3.5" />{" "}
                      {g.isActive ? "Deactivate" : "Reactivate"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy === g.id + ":delete"}
                      title={
                        g.ticketCount > 0
                          ? "Groups with ticket history cannot be deleted - deactivate instead"
                          : "Delete group"
                      }
                      onClick={() => {
                        if (
                          !confirm(
                            "Delete this group permanently? Only groups with no ticket history can be deleted.",
                          )
                        )
                          return;
                        run(g.id + ":delete", () =>
                          api(`/api/org/groups/${g.id}`, { method: "DELETE" }),
                        );
                      }}
                    >
                      <Trash className="h-3.5 w-3.5" /> Delete
                    </Button>
                  </div>
                )}
              </div>
              <div>
                <p className="mb-2 text-xs font-medium text-muted-foreground">
                  Members ({g.memberIds.length})
                </p>
                <div className="flex flex-wrap gap-2">
                  {activeMembers.map((m) => {
                    const member = g.memberIds.includes(m.id);
                    return (
                      <button
                        key={m.id}
                        disabled={
                          !permissions.groupManage || busy === g.id + ":members"
                        }
                        onClick={() =>
                          run(g.id + ":members", () =>
                            api(`/api/org/groups/${g.id}/members`, {
                              method: "PUT",
                              body: {
                                userIds: member
                                  ? g.memberIds.filter((x) => x !== m.id)
                                  : [...g.memberIds, m.id],
                              },
                            }),
                          )
                        }
                        className={cn(
                          "rounded border px-2.5 py-1 text-xs font-medium transition disabled:cursor-default",
                          member
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border text-muted-foreground hover:border-input",
                        )}
                      >
                        {member ? "✓" : "+"}
                        {m.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {permissions.groupManage && activeDepartments.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Plus className="h-4 w-4" /> New group
            </CardTitle>
            <CardDescription>
              A group is a support team inside one department.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                run("create-group", async () => {
                  await api("/api/org/groups", {
                    method: "POST",
                    body: {
                      name: form.name,
                      description: form.description || null,
                      departmentId: form.departmentId || defaultDept,
                    },
                  });
                  setForm({ name: "", description: "", departmentId: "" });
                });
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="grp-name">Name</Label>
                <Input
                  id="grp-name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Payments & Refunds"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="grp-desc">Description</Label>
                <Input
                  id="grp-desc"
                  value={form.description}
                  onChange={(e) =>
                    setForm({ ...form, description: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="grp-dept">Department</Label>
                <Select
                  id="grp-dept"
                  value={form.departmentId || defaultDept}
                  onChange={(e) =>
                    setForm({ ...form, departmentId: e.target.value })
                  }
                  className="h-10"
                >
                  {activeDepartments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </div>
              <Button
                type="submit"
                className="w-full"
                disabled={busy === "create-group"}
              >
                {busy === "create-group" && (
                  <CircleNotch className="h-4 w-4 animate-spin" />
                )}{" "}
                Create group
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Members */
/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/* Roles & assignments */
/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/* Audit */
/* -------------------------------------------------------------------------- */

function AuditTab({ audit }: { audit: AuditEntry[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Audit log</CardTitle>
        <CardDescription>
          Append-only record of organisation, role and security events (latest
          100 shown).
        </CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        <div className="divide-y">
          {audit.length === 0 && (
            <p className="px-5 py-4 text-sm text-muted-foreground">
              No audit entries yet.
            </p>
          )}
          {audit.map((a) => (
            <div
              key={a.id}
              className="flex flex-col gap-1 px-5 py-3 sm:flex-row sm:items-baseline sm:gap-4"
            >
              <time className="shrink-0 font-mono text-xs text-muted-foreground">
                {new Date(a.createdAt).toLocaleString()}
              </time>
              <div className="min-w-0 flex-1">
                <p className="text-sm">
                  <span className="font-medium">{a.action}</span>{" "}
                  <span className="text-muted-foreground">
                    by {a.actorName ?? "system"} · {a.entityType}
                  </span>
                </p>
                {a.details && Object.keys(a.details).length > 0 && (
                  <p
                    className="truncate font-mono text-[11px] text-muted-foreground"
                    title={JSON.stringify(a.details)}
                  >
                    {JSON.stringify(a.details)}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

/* -------------------------------------------------------------------------- */
/* Ticket setup (types + custom fields) */
/* -------------------------------------------------------------------------- */

const FIELD_TYPE_LABELS: Record<string, string> = {
  text: "Short text",
  textarea: "Long text",
  number: "Number",
  date: "Date",
  select: "Dropdown",
  multiselect: "Multi-select",
  checkbox: "Checkbox",
};

function deptName(departments: Department[], id: string | null) {
  if (!id) return "Tenant-wide";
  return departments.find((d) => d.id === id)?.name ?? "Department";
}

function TaxonomyTab({
  ticketTypes,
  customFields,
  departments,
  permissions,
  busy,
  run,
  activeDepartments,
}: Props & {
  busy: string;
  run: (k: string, fn: () => Promise<unknown>) => Promise<void>;
  activeDepartments: Department[];
}) {
  const canManage = permissions.canManageFields;
  const deptOptions = (
    <Select name="departmentId" defaultValue="" className="h-9">
      <option value="">Tenant-wide</option>
      {activeDepartments.map((d) => (
        <option key={d.id} value={d.id}>
          {d.name}
        </option>
      ))}
    </Select>
  );

  return (
    <div className="space-y-6">
      {/* Ticket types */}
      <Card>
        <CardHeader>
          <CardTitle>Ticket types</CardTitle>
          <CardDescription>
            The types an agent can pick when creating a ticket. Tenant-wide
            types apply everywhere; department types apply only to that
            department. Deactivating hides a type without breaking existing
            tickets.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="divide-y">
            {ticketTypes.length === 0 && (
              <p className="px-5 py-4 text-sm text-muted-foreground">
                No ticket types yet.
              </p>
            )}
            {ticketTypes.map((t) => (
              <div
                key={t.id}
                className={cn(
                  "flex flex-wrap items-center gap-3 px-5 py-3",
                  !t.isActive && "opacity-60",
                )}
              >
                <span
                  className="h-3 w-3 shrink-0 rounded-full"
                  style={{ backgroundColor: t.color }}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">
                    {t.name}{" "}
                    <span className="font-mono text-xs font-normal text-muted-foreground">
                      {t.slug}
                    </span>
                    {!t.isActive && (
                      <Badge variant="secondary" className="ml-2">
                        Inactive
                      </Badge>
                    )}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {t.description || "No description"} ·{" "}
                    {deptName(departments, t.departmentId)}
                  </p>
                </div>
                {canManage && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy === "type:" + t.id}
                    onClick={() =>
                      run("type:" + t.id, () =>
                        api(`/api/manage/ticket-types/${t.id}`, {
                          method: "PATCH",
                          body: { isActive: !t.isActive },
                        }),
                      )
                    }
                  >
                    <Power className="h-3.5 w-3.5" />{" "}
                    {t.isActive ? "Deactivate" : "Reactivate"}
                  </Button>
                )}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Plus className="h-4 w-4" /> New ticket type
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-3 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                run("create-type", async () => {
                  await api("/api/manage/ticket-types", {
                    method: "POST",
                    body: {
                      name: String(fd.get("name") || ""),
                      description: String(fd.get("description") || "") || null,
                      color: String(fd.get("color") || "#4C1D95"),
                      departmentId:
                        String(fd.get("departmentId") || "") || null,
                    },
                  });
                  (e.target as HTMLFormElement).reset();
                });
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="tt-name">Name</Label>
                <Input
                  id="tt-name"
                  name="name"
                  placeholder="Refund request"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tt-desc">Description</Label>
                <Input
                  id="tt-desc"
                  name="description"
                  placeholder="When to use this type"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tt-color">Colour</Label>
                <Input
                  id="tt-color"
                  name="color"
                  type="color"
                  defaultValue="#4C1D95"
                  className="h-9 w-20 p-1"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Scope</Label>
                {deptOptions}
              </div>
              <div className="sm:col-span-2">
                <Button type="submit" disabled={busy === "create-type"}>
                  {busy === "create-type" && (
                    <CircleNotch className="h-4 w-4 animate-spin" />
                  )}{" "}
                  Create type
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Custom fields */}
      <Card>
        <CardHeader>
          <CardTitle>Custom fields</CardTitle>
          <CardDescription>
            Extra questions asked when a ticket is created. Values are stored on
            the ticket. Required fields must be answered before the ticket can
            be created.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="divide-y">
            {customFields.length === 0 && (
              <p className="px-5 py-4 text-sm text-muted-foreground">
                No custom fields yet.
              </p>
            )}
            {customFields.map((f) => (
              <div
                key={f.id}
                className={cn(
                  "flex flex-wrap items-center gap-3 px-5 py-3",
                  !f.isActive && "opacity-60",
                )}
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">
                    {f.name}{" "}
                    {f.isRequired && (
                      <span className="text-destructive">*</span>
                    )}
                    {""}
                    <span className="font-mono text-xs font-normal text-muted-foreground">
                      {f.slug}
                    </span>
                    <Badge variant="secondary" className="ml-2">
                      {FIELD_TYPE_LABELS[f.fieldType] ?? f.fieldType}
                    </Badge>
                    {!f.isActive && (
                      <Badge variant="secondary" className="ml-1">
                        Inactive
                      </Badge>
                    )}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {f.helpText || "No help text"} ·{" "}
                    {deptName(departments, f.departmentId)}
                  </p>
                </div>
                {canManage && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy === "field:" + f.id}
                    onClick={() =>
                      run("field:" + f.id, () =>
                        api(`/api/manage/custom-fields/${f.id}`, {
                          method: "PATCH",
                          body: { isActive: !f.isActive },
                        }),
                      )
                    }
                  >
                    <Power className="h-3.5 w-3.5" />{" "}
                    {f.isActive ? "Deactivate" : "Reactivate"}
                  </Button>
                )}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {canManage && (
        <CustomFieldForm
          busy={busy}
          run={run}
          activeDepartments={activeDepartments}
        />
      )}
    </div>
  );
}

function CustomFieldForm({
  busy,
  run,
  activeDepartments,
}: {
  busy: string;
  run: (k: string, fn: () => Promise<unknown>) => Promise<void>;
  activeDepartments: Department[];
}) {
  const [fieldType, setFieldType] = useState("text");
  const [optionsText, setOptionsText] = useState("");
  const needsOptions = fieldType === "select" || fieldType === "multiselect";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Plus className="h-4 w-4" /> New custom field
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const options = needsOptions
              ? optionsText
                  .split("\n")
                  .map((l) => l.trim())
                  .filter(Boolean)
                  .map((l) => {
                    const [value, label] = l.split("|").map((s) => s.trim());
                    return label ? { value, label } : { value };
                  })
              : [];
            run("create-field", async () => {
              await api("/api/manage/custom-fields", {
                method: "POST",
                body: {
                  name: String(fd.get("name") || ""),
                  fieldType,
                  options,
                  helpText: String(fd.get("helpText") || "") || null,
                  isRequired: Boolean(fd.get("isRequired")),
                  departmentId: String(fd.get("departmentId") || "") || null,
                },
              });
              (e.target as HTMLFormElement).reset();
              setFieldType("text");
              setOptionsText("");
            });
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="cf-name">Name</Label>
            <Input
              id="cf-name"
              name="name"
              placeholder="Order number"
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cf-type">Field type</Label>
            <Select
              id="cf-type"
              value={fieldType}
              onChange={(e) => setFieldType(e.target.value)}
              className="h-10"
            >
              {Object.entries(FIELD_TYPE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </div>
          {needsOptions && (
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="cf-options">
                Options (one per line; optional <code>value|label</code>)
              </Label>
              <textarea
                id="cf-options"
                value={optionsText}
                onChange={(e) => setOptionsText(e.target.value)}
                rows={4}
                placeholder={"urgent|Urgent\nhigh\nlow"}
                className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="cf-help">Help text</Label>
            <Input
              id="cf-help"
              name="helpText"
              placeholder="Shown under the field"
            />
          </div>
          <div className="space-y-1.5">
            <Label>Scope</Label>
            <Select name="departmentId" defaultValue="" className="h-10">
              <option value="">Tenant-wide</option>
              {activeDepartments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </div>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" name="isRequired" value="1" /> Required when
            creating a ticket
          </label>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={busy === "create-field"}>
              {busy === "create-field" && (
                <CircleNotch className="h-4 w-4 animate-spin" />
              )}{" "}
              Create field
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
