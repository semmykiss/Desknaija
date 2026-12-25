"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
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
  Building2,
  Users,
  ShieldCheck,
  History,
  Plus,
  Loader2,
  Lock,
  Power,
  Trash2,
  UserPlus,
  UserMinus,
  KeyRound,
  ClipboardList,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";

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
  "departments" | "groups" | "members" | "roles" | "taxonomy" | "audit";

export function OrganisationManager(props: Props) {
  const { permissions: p, currentUserId } = props;
  const router = useRouter();
  const tabs = useMemo(() => {
    const list: { key: TabKey; label: string; icon: any }[] = [];
    if (p.departmentView)
      list.push({ key: "departments", label: "Departments", icon: Building2 });
    if (p.groupView) list.push({ key: "groups", label: "Groups", icon: Users });
    if (p.userView)
      list.push({ key: "members", label: "Members", icon: Users });
    if (p.roleView)
      list.push({ key: "roles", label: "Roles & access", icon: ShieldCheck });
    if (p.taxonomyEnabled)
      list.push({
        key: "taxonomy",
        label: "Ticket setup",
        icon: ClipboardList,
      });
    if (p.auditView)
      list.push({ key: "audit", label: "Audit log", icon: History });
    return list;
  }, [p]);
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
        subtitle="Departments, support groups, members, roles and the audit trail. Nothing with ticket history is ever deleted."
        icon={<Building2 className="h-5 w-5" />}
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
                ? "bg-primary/10 text-primary shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.15)]"
                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            <t.icon className="h-4 w-4" /> {t.label}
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
      {tab === "members" && p.userView && (
        <MembersTab
          {...props}
          busy={busy}
          run={run}
          currentUserId={currentUserId}
        />
      )}
      {tab === "roles" && p.roleView && (
        <RolesTab
          {...props}
          busy={busy}
          run={run}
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
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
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
                  <Loader2 className="h-4 w-4 animate-spin" />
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
                      <Trash2 className="h-3.5 w-3.5" /> Delete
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
                  <Loader2 className="h-4 w-4 animate-spin" />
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

function MembersTab({
  members,
  permissions,
  busy,
  run,
  currentUserId,
  departments,
  groups,
}: Props & {
  busy: string;
  run: (k: string, fn: () => Promise<unknown>) => Promise<void>;
  currentUserId: string;
}) {
  const [search, setSearch] = useState("");
  const visible = members.filter(
    (m) =>
      !search ||
      m.name.toLowerCase().includes(search.toLowerCase()) ||
      m.email.toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle>Workspace members</CardTitle>
          <CardDescription>
            {members.filter((m) => m.isActive).length} active ·{" "}
            {members.filter((m) => !m.isActive).length} deactivated. Members are
            never deleted.
          </CardDescription>
        </div>
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search members…"
          className="h-9 w-56"
        />
      </CardHeader>
      <CardContent className="p-0">
        <div className="divide-y">
          {visible.map((m) => {
            const deptNames = departments
              .filter((d) => (m as any).departmentIds?.includes(d.id))
              .map((d) => d.name);
            return (
              <div
                key={m.id}
                className={cn(
                  "flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center",
                  !m.isActive && "opacity-60",
                )}
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {m.name}{" "}
                    {m.id === currentUserId && (
                      <span className="text-xs font-normal text-muted-foreground">
                        (you)
                      </span>
                    )}
                    {!m.isActive && (
                      <Badge variant="secondary" className="ml-2">
                        Deactivated
                      </Badge>
                    )}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {m.email}
                    {m.title ? ` · ${m.title}` : ""}
                    {m.role ? ` · legacy role: ${m.role}` : ""}
                  </p>
                  {deptNames && deptNames.length > 0 && (
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      Departments: {deptNames.join(",")}
                    </p>
                  )}
                </div>
                {permissions.userManage && m.id !== currentUserId && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy === m.id}
                    onClick={() =>
                      run(m.id, () =>
                        api(`/api/agents/${m.id}`, {
                          method: "PATCH",
                          body: { isActive: !m.isActive },
                        }),
                      )
                    }
                  >
                    {busy === m.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : m.isActive ? (
                      <UserMinus className="h-3.5 w-3.5" />
                    ) : (
                      <UserPlus className="h-3.5 w-3.5" />
                    )}
                    {m.isActive ? "Deactivate" : "Reactivate"}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
        <p className="border-t px-5 py-3 text-xs text-muted-foreground">
          To add a member, send an invitation from the{" "}
          <a
            className="font-medium text-primary underline"
            href="/dashboard/agents"
          >
            Agents page
          </a>
          . Invitations capture the role and scope granted.
        </p>
      </CardContent>
    </Card>
  );
}

/* -------------------------------------------------------------------------- */
/* Roles & assignments */
/* -------------------------------------------------------------------------- */

function RolesTab({
  roles,
  assignments,
  permissionCatalogue,
  members,
  departments,
  groups,
  permissions,
  busy,
  run,
  activeMembers,
  activeDepartments,
  activeGroups,
}: Props & {
  busy: string;
  run: (k: string, fn: () => Promise<unknown>) => Promise<void>;
  activeMembers: Member[];
  activeDepartments: Department[];
  activeGroups: Group[];
}) {
  const [roleForm, setRoleForm] = useState<{
    name: string;
    description: string;
    permissions: string[];
  }>({ name: "", description: "", permissions: [] });
  const [assignForm, setAssignForm] = useState({
    userId: "",
    roleId: "",
    scopeType: "department",
    scopeId: "",
  });
  const [showPerms, setShowPerms] = useState<string | null>(null);

  const categories = useMemo(() => {
    const map = new Map<string, typeof permissionCatalogue>();
    for (const perm of permissionCatalogue) {
      const list = map.get(perm.category) ?? [];
      list.push(perm);
      map.set(perm.category, list);
    }
    return [...map.entries()];
  }, [permissionCatalogue]);

  const assignableRoles = roles.filter(
    (r) => r.isActive && r.key !== "platform_admin",
  );
  const scopeTargets =
    assignForm.scopeType === "department"
      ? activeDepartments
      : assignForm.scopeType === "group"
        ? activeGroups
        : [];

  return (
    <div className="space-y-6">
      {permissions.userManage && (
        <div className="flex flex-col gap-2 rounded-xl border border-primary/20 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium">
              Job-description module access
            </p>
            <p className="text-xs text-muted-foreground">
              Assign view/manage modules per agent on Agents &amp; Teams
              without creating a new role for every job description.
            </p>
          </div>
          <Link
            href="/dashboard/agents"
            className="inline-flex shrink-0 items-center justify-center rounded-md border border-input bg-card px-3 py-2 text-xs font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-accent"
          >
            Open Agents &amp; Teams
          </Link>
        </div>
      )}
      <div className="grid gap-6 xl:grid-cols-2">
        {/* Assignments */}
        <Card>
          <CardHeader>
            <CardTitle>Role assignments</CardTitle>
            <CardDescription>
              Each assignment bundles a role&apos;s permissions at one scope:
              own tickets, a group, a department, or the whole tenant.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="divide-y">
              {assignments.length === 0 && (
                <p className="px-5 py-4 text-sm text-muted-foreground">
                  No assignments yet.
                </p>
              )}
              {assignments.map((a) => {
                const target = a.scopeId
                  ? (departments.find((d) => d.id === a.scopeId)?.name ??
                    groups.find((g) => g.id === a.scopeId)?.name ??
                    a.scopeId)
                  : null;
                return (
                  <div key={a.id} className="flex items-center gap-3 px-5 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        {a.userName}{" "}
                        <span className="font-normal text-muted-foreground">
                          · {a.roleName}
                        </span>
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {a.scopeType} scope{target ? `: ${target}` : ""} ·{" "}
                        {a.userEmail}
                      </p>
                    </div>
                    {permissions.roleManage && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy === "revoke:" + a.id}
                        onClick={() => {
                          if (
                            !confirm(
                              `Revoke ${a.userName}'s ${a.roleName} assignment?`,
                            )
                          )
                            return;
                          run("revoke:" + a.id, () =>
                            api(`/api/org/assignments/${a.id}`, {
                              method: "DELETE",
                            }),
                          );
                        }}
                      >
                        {busy === "revoke:" + a.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <UserMinus className="h-3.5 w-3.5" />
                        )}{" "}
                        Revoke
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>

        {/* Grant */}
        {permissions.roleManage && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <KeyRound className="h-4 w-4" /> Grant an assignment
              </CardTitle>
              <CardDescription>
                You can only grant permissions and scopes you hold yourself.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  const role = roles.find((r) => r.id === assignForm.roleId);
                  const needsTarget =
                    assignForm.scopeType === "department" ||
                    assignForm.scopeType === "group";
                  const scopeId = needsTarget
                    ? assignForm.scopeId || scopeTargets[0]?.id || null
                    : null;
                  run("assign", async () => {
                    await api("/api/org/assignments", {
                      method: "POST",
                      body: {
                        userId: assignForm.userId,
                        roleId: assignForm.roleId,
                        scopeType: assignForm.scopeType,
                        scopeId,
                      },
                    });
                    setAssignForm({
                      userId: "",
                      roleId: "",
                      scopeType: "department",
                      scopeId: "",
                    });
                    void role;
                  });
                }}
              >
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="as-user">Member</Label>
                    <Select
                      id="as-user"
                      value={assignForm.userId}
                      onChange={(e) =>
                        setAssignForm({ ...assignForm, userId: e.target.value })
                      }
                      className="h-10"
                      required
                    >
                      <option value="">Choose…</option>
                      {activeMembers.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="as-role">Role</Label>
                    <Select
                      id="as-role"
                      value={assignForm.roleId}
                      onChange={(e) =>
                        setAssignForm({ ...assignForm, roleId: e.target.value })
                      }
                      className="h-10"
                      required
                    >
                      <option value="">Choose…</option>
                      {assignableRoles.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="as-scope">Scope</Label>
                    <Select
                      id="as-scope"
                      value={assignForm.scopeType}
                      onChange={(e) =>
                        setAssignForm({
                          ...assignForm,
                          scopeType: e.target.value,
                          scopeId: "",
                        })
                      }
                      className="h-10"
                    >
                      <option value="own">Own tickets</option>
                      <option value="group">One group</option>
                      <option value="department">One department</option>
                      <option value="tenant">Whole tenant</option>
                    </Select>
                  </div>
                  {scopeTargets.length > 0 && (
                    <div className="space-y-1.5">
                      <Label htmlFor="as-target">
                        {assignForm.scopeType === "department"
                          ? "Department"
                          : "Group"}
                      </Label>
                      <Select
                        id="as-target"
                        value={assignForm.scopeId || scopeTargets[0]?.id || ""}
                        onChange={(e) =>
                          setAssignForm({
                            ...assignForm,
                            scopeId: e.target.value,
                          })
                        }
                        className="h-10"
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
                <Button
                  type="submit"
                  className="w-full"
                  disabled={
                    busy === "assign" ||
                    !assignForm.userId ||
                    !assignForm.roleId
                  }
                >
                  {busy === "assign" && (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  )}{" "}
                  Grant assignment
                </Button>
              </form>
            </CardContent>
          </Card>
        )}
      </div>

      {/* Roles */}
      <Card>
        <CardHeader>
          <CardTitle>Roles</CardTitle>
          <CardDescription>
            Default system roles are fixed; create custom roles to bundle
            exactly the permissions you need.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="divide-y">
            {roles.map((r) => (
              <div key={r.id} className="px-5 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium">
                      {r.name}{" "}
                      <span className="font-mono text-xs font-normal text-muted-foreground">
                        {r.key}
                      </span>
                      {r.isSystem && (
                        <Badge variant="secondary" className="ml-2">
                          System
                        </Badge>
                      )}
                      {!r.isActive && (
                        <Badge variant="secondary" className="ml-2">
                          Inactive
                        </Badge>
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {r.description} · {r.permissions.length} permissions ·{" "}
                      {r.assignmentCount} active assignments
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setShowPerms(showPerms === r.id ? null : r.id)
                      }
                    >
                      {showPerms === r.id ? "Hide" : "Permissions"}
                    </Button>
                    {permissions.roleManage && !r.isSystem && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy === "role-del:" + r.id}
                        onClick={() => {
                          if (!confirm(`Delete custom role ${r.name}?`)) return;
                          run("role-del:" + r.id, () =>
                            api(`/api/org/roles/${r.id}`, { method: "DELETE" }),
                          );
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete
                      </Button>
                    )}
                  </div>
                </div>
                {showPerms === r.id && (
                  <p className="mt-2 flex flex-wrap gap-1">
                    {r.permissions.length === 0 && (
                      <span className="text-xs text-muted-foreground">
                        No permissions (deny by default).
                      </span>
                    )}
                    {r.permissions.map((code) => (
                      <code
                        key={code}
                        className="rounded bg-muted px-1.5 py-0.5 text-[11px]"
                      >
                        {code}
                      </code>
                    ))}
                  </p>
                )}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {permissions.roleManage && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Plus className="h-4 w-4" /> New custom role
            </CardTitle>
            <CardDescription>
              Select only the permissions the role should bundle. You cannot
              bundle permissions you do not hold.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                run("create-role", async () => {
                  await api("/api/org/roles", {
                    method: "POST",
                    body: {
                      name: roleForm.name,
                      description: roleForm.description || null,
                      permissions: roleForm.permissions,
                    },
                  });
                  setRoleForm({ name: "", description: "", permissions: [] });
                });
              }}
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="role-name">Role name</Label>
                  <Input
                    id="role-name"
                    value={roleForm.name}
                    onChange={(e) =>
                      setRoleForm({ ...roleForm, name: e.target.value })
                    }
                    placeholder="Billing supervisor"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="role-desc">Description</Label>
                  <Input
                    id="role-desc"
                    value={roleForm.description}
                    onChange={(e) =>
                      setRoleForm({ ...roleForm, description: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {categories.map(([cat, perms]) => (
                  <fieldset key={cat} className="rounded-lg border p-3">
                    <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {cat}
                    </legend>
                    <div className="space-y-1.5">
                      {perms.map((perm) => (
                        <label
                          key={perm.code}
                          className="flex items-start gap-2 text-xs"
                          title={perm.description}
                        >
                          <input
                            type="checkbox"
                            className="mt-0.5"
                            checked={roleForm.permissions.includes(perm.code)}
                            onChange={(e) =>
                              setRoleForm({
                                ...roleForm,
                                permissions: e.target.checked
                                  ? [...roleForm.permissions, perm.code]
                                  : roleForm.permissions.filter(
                                      (c) => c !== perm.code,
                                    ),
                              })
                            }
                          />
                          <span className="font-mono">{perm.code}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ))}
              </div>
              <Button
                type="submit"
                disabled={busy === "create-role" || !roleForm.name.trim()}
              >
                {busy === "create-role" && (
                  <Loader2 className="h-4 w-4 animate-spin" />
                )}{" "}
                Create role
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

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
                    <Loader2 className="h-4 w-4 animate-spin" />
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
                <Loader2 className="h-4 w-4 animate-spin" />
              )}{" "}
              Create field
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
