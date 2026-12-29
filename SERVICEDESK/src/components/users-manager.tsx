"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api } from "@/lib/api-client";
import { cn, initials } from "@/lib/utils";
import {
  Users,
  UserPlus,
  PencilSimple,
  Trash,
  CircleNotch,
  UserMinus,
  UserCheck,
  MagnifyingGlass,
  ShieldCheck,
  Key,
  LockKey,
} from "@phosphor-icons/react/ssr";

export type UserMember = {
  id: string;
  name: string;
  email: string;
  role: string;
  title: string | null;
  availability: string;
  isActive: boolean;
  deactivatedAt: string | null;
  mfaEnabled: boolean;
  departmentIds: string[];
};

export type UserDepartment = {
  id: string;
  name: string;
  slug: string;
};

const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  agent: "Agent",
  customer: "Customer",
};

const ROLE_OPTIONS = [
  { value: "admin", label: "Admin" },
  { value: "agent", label: "Agent" },
  { value: "customer", label: "Customer" },
];

const AVAILABILITY_OPTIONS = [
  { value: "online", label: "Online" },
  { value: "away", label: "Away" },
  { value: "offline", label: "Offline" },
];

const AVAILABILITY_DOT: Record<string, string> = {
  online: "bg-success",
  away: "bg-warning",
  offline: "bg-border",
};

type FormState = {
  name: string;
  email: string;
  password: string;
  role: string;
  title: string;
  departmentId: string;
  availability: string;
};

function roleBadgeClass(role: string) {
  switch (role) {
    case "owner":
      return "bg-primary/10 text-primary";
    case "admin":
      return "bg-info/15 text-info";
    case "agent":
      return "bg-success/15 text-success";
    default:
      return "bg-muted text-muted-foreground";
  }
}

export function UsersManager({
  members,
  departments,
  currentUserId,
  canManage,
}: {
  members: UserMember[];
  departments: UserDepartment[];
  currentUserId: string;
  canManage: boolean;
}) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<UserMember | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [rowBusy, setRowBusy] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [resetTarget, setResetTarget] = useState<UserMember | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [resetConfirm, setResetConfirm] = useState("");
  const [resetError, setResetError] = useState("");
  const [resetSaving, setResetSaving] = useState(false);

  const defaultDepartmentId = departments[0]?.id ?? "";

  const [form, setForm] = useState<FormState>({
    name: "",
    email: "",
    password: "",
    role: "agent",
    title: "",
    departmentId: defaultDepartmentId,
    availability: "online",
  });

  const activeCount = members.filter((m) => m.isActive).length;
  const inactiveCount = members.length - activeCount;

  const departmentName = (id: string) =>
    departments.find((d) => d.id === id)?.name ?? null;

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter((m) => {
      if (roleFilter !== "all" && m.role !== roleFilter) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        (m.title ?? "").toLowerCase().includes(q)
      );
    });
  }, [members, search, roleFilter]);

  function openCreate() {
    setEditing(null);
    setForm({
      name: "",
      email: "",
      password: "",
      role: "agent",
      title: "",
      departmentId: defaultDepartmentId,
      availability: "online",
    });
    setFormError("");
    setOpen(true);
  }

  function openEdit(member: UserMember) {
    setEditing(member);
    setForm({
      name: member.name,
      email: member.email,
      password: "",
      role: member.role,
      title: member.title ?? "",
      departmentId: member.departmentIds[0] ?? defaultDepartmentId,
      availability: member.availability,
    });
    setFormError("");
    setOpen(true);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canManage) return;
    setFormError("");

    if (!editing && form.password.length < 8) {
      setFormError("Password must be at least 8 characters.");
      return;
    }
    if (editing && form.password && form.password.length < 8) {
      setFormError("New password must be at least 8 characters.");
      return;
    }

    setSaving(true);
    try {
      if (editing) {
        const roleLocked =
          editing.role === "owner" || editing.id === currentUserId;
        const body: Record<string, unknown> = {
          name: form.name.trim(),
          email: form.email.trim(),
          title: form.title.trim() || null,
          availability: form.availability,
          departmentId: form.departmentId || null,
        };
        if (!roleLocked) body.role = form.role;
        if (form.password) body.password = form.password;
        await api(`/api/org/members/${editing.id}`, {
          method: "PATCH",
          body,
        });
        setNotice(`${form.name.trim()} was updated.`);
      } else {
        await api("/api/org/members", {
          method: "POST",
          body: {
            name: form.name.trim(),
            email: form.email.trim(),
            password: form.password,
            role: form.role,
            title: form.title.trim() || null,
            departmentId: form.departmentId || null,
            availability: form.availability,
            isActive: true,
          },
        });
        setNotice(`${form.name.trim()} was created.`);
      }
      setOpen(false);
      router.refresh();
    } catch (err: any) {
      setFormError(err?.message ?? "Could not save user");
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(member: UserMember) {
    setRowBusy(member.id);
    setActionError("");
    setNotice("");
    try {
      await api(`/api/org/members/${member.id}`, {
        method: "PATCH",
        body: { isActive: !member.isActive },
      });
      setNotice(
        `${member.name} was ${member.isActive ? "deactivated" : "reactivated"}.`,
      );
      router.refresh();
    } catch (err: any) {
      setActionError(err?.message ?? "Could not update user");
    } finally {
      setRowBusy("");
    }
  }

  async function remove(member: UserMember) {
    const confirmed = window.confirm(
      `Delete ${member.name}? If they have ticket or conversation history, the account will be deactivated instead so that history is preserved.`,
    );
    if (!confirmed) return;
    setRowBusy(member.id);
    setActionError("");
    setNotice("");
    try {
      const result = await api<{ deleted: boolean; deactivated?: boolean }>(
        `/api/org/members/${member.id}`,
        { method: "DELETE" },
      );
      setNotice(
        result.deactivated
          ? `${member.name} has ticket or conversation history, so the account was deactivated instead of deleted.`
          : `${member.name} was deleted.`,
      );
      router.refresh();
    } catch (err: any) {
      setActionError(err?.message ?? "Could not delete user");
    } finally {
      setRowBusy("");
    }
  }

  function openResetPassword(member: UserMember) {
    setResetTarget(member);
    setResetPassword("");
    setResetConfirm("");
    setResetError("");
  }

  async function submitResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetTarget) return;
    setResetError("");
    if (resetPassword.length < 8) {
      setResetError("Password must be at least 8 characters.");
      return;
    }
    if (resetPassword !== resetConfirm) {
      setResetError("The two passwords do not match.");
      return;
    }
    setResetSaving(true);
    setActionError("");
    setNotice("");
    try {
      await api(`/api/org/members/${resetTarget.id}/reset-password`, {
        method: "POST",
        body: { password: resetPassword },
      });
      setNotice(`Password reset for ${resetTarget.name}.`);
      setResetTarget(null);
    } catch (err: any) {
      setResetError(err?.message ?? "Could not reset password");
    } finally {
      setResetSaving(false);
    }
  }

  async function resetMfa(member: UserMember) {
    const confirmed = window.confirm(
      `Reset two-factor authentication for ${member.name}? They will be able to sign in without a 2FA code and enroll a new authenticator app.`,
    );
    if (!confirmed) return;
    setRowBusy(member.id);
    setActionError("");
    setNotice("");
    try {
      await api(`/api/org/members/${member.id}/reset-mfa`, {
        method: "POST",
      });
      setNotice(`Two-factor authentication reset for ${member.name}.`);
      router.refresh();
    } catch (err: any) {
      setActionError(err?.message ?? "Could not reset 2FA");
    } finally {
      setRowBusy("");
    }
  }

  const roleLocked = Boolean(
    editing && (editing.role === "owner" || editing.id === currentUserId),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Users"
        subtitle="Create, edit, deactivate and delete workspace user accounts. Users with ticket history are deactivated instead of deleted."
        icon={<Users className="h-5 w-5" />}
        action={
          canManage ? (
            <Button type="button" onClick={openCreate}>
              <UserPlus className="h-4 w-4" /> Add user
            </Button>
          ) : undefined
        }
      />

      {!canManage && (
        <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
          You can view workspace users, but creating, editing and deleting
          accounts requires tenant-wide user management permission.
        </div>
      )}

      {actionError && (
        <div
          className="rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
          role="alert"
        >
          {actionError}
        </div>
      )}
      {notice && (
        <div
          className="rounded-lg border border-success/20 bg-success/10 px-4 py-2.5 text-sm text-success"
          role="status"
        >
          {notice}
        </div>
      )}

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Users className="h-4 w-4" /> Workspace users
            </CardTitle>
            <CardDescription>
              {activeCount} active · {inactiveCount} deactivated ·{" "}
              {members.length} total
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <MagnifyingGlass
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search users…"
                aria-label="Search users"
                className="h-9 w-56 pl-9"
              />
            </div>
            <Select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              aria-label="Filter by role"
              className="h-9 w-36"
            >
              <option value="all">All roles</option>
              {Object.entries(ROLE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {visible.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-muted-foreground">
              No users match your filters.
            </div>
          ) : (
            <div className="divide-y">
              {visible.map((m) => {
                const isSelf = m.id === currentUserId;
                const isOwner = m.role === "owner";
                const deptNames = m.departmentIds
                  .map(departmentName)
                  .filter((x): x is string => Boolean(x));
                const busy = rowBusy === m.id;
                return (
                  <div
                    key={m.id}
                    className={cn(
                      "flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center",
                      !m.isActive && "opacity-65",
                    )}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <div className="relative">
                        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
                          {initials(m.name)}
                        </div>
                        <span
                          className={cn(
                            "absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded border-2 border-card",
                            m.isActive
                              ? AVAILABILITY_DOT[m.availability] ?? "bg-border"
                              : "bg-border",
                          )}
                        />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">
                          {m.name}{" "}
                          {isSelf && (
                            <span className="text-xs font-normal text-muted-foreground">
                              (you)
                            </span>
                          )}
                          {!m.isActive && (
                            <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                              Deactivated
                            </span>
                          )}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {m.email}
                          {m.title ? ` · ${m.title}` : ""}
                        </p>
                        {deptNames.length > 0 && (
                          <p className="mt-0.5 truncate text-xs text-muted-foreground">
                            Departments: {deptNames.join(", ")}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium capitalize",
                          roleBadgeClass(m.role),
                        )}
                      >
                        {m.role === "owner" && (
                          <ShieldCheck className="h-3 w-3" />
                        )}
                        {ROLE_LABELS[m.role] ?? m.role}
                      </span>
                      {m.mfaEnabled && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2 py-1 text-xs font-medium text-success"
                          title="Two-factor authentication is enabled"
                        >
                          <LockKey className="h-3 w-3" /> 2FA
                        </span>
                      )}
                      {canManage && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => openEdit(m)}
                            disabled={busy}
                            title={`Edit ${m.name}`}
                          >
                            <PencilSimple className="h-3.5 w-3.5" /> Edit
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => openResetPassword(m)}
                            disabled={busy}
                            title={`Reset password for ${m.name}`}
                          >
                            <Key className="h-3.5 w-3.5" /> Reset password
                          </Button>
                          {m.mfaEnabled && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => resetMfa(m)}
                              disabled={busy}
                              title={`Reset 2FA for ${m.name}`}
                            >
                              <LockKey className="h-3.5 w-3.5" /> Reset 2FA
                            </Button>
                          )}
                          {!isSelf && !isOwner && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => toggleActive(m)}
                              disabled={busy}
                              title={
                                m.isActive
                                  ? `Deactivate ${m.name}`
                                  : `Reactivate ${m.name}`
                              }
                            >
                              {busy ? (
                                <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                              ) : m.isActive ? (
                                <UserMinus className="h-3.5 w-3.5" />
                              ) : (
                                <UserCheck className="h-3.5 w-3.5" />
                              )}
                              {m.isActive ? "Deactivate" : "Activate"}
                            </Button>
                          )}
                          {!isSelf && !isOwner && (
                            <button
                              type="button"
                              onClick={() => remove(m)}
                              disabled={busy}
                              className="rounded-md p-2 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                              title={`Delete ${m.name}`}
                              aria-label={`Delete ${m.name}`}
                            >
                              {busy ? (
                                <CircleNotch className="h-4 w-4 animate-spin" />
                              ) : (
                                <Trash className="h-4 w-4" />
                              )}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={Boolean(resetTarget)}
        onOpenChange={(next) => !resetSaving && !next && setResetTarget(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Reset password</DialogTitle>
            <DialogDescription>
              Set a new password for {resetTarget?.name}. Share it with them
              through a secure channel; they can change it after signing in.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submitResetPassword} className="mt-4 space-y-4">
            {resetError && (
              <div
                className="rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                role="alert"
              >
                {resetError}
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="reset-password">New password</Label>
              <Input
                id="reset-password"
                type="password"
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
                placeholder="At least 8 characters"
                minLength={8}
                required
                autoComplete="new-password"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reset-password-confirm">Confirm password</Label>
              <Input
                id="reset-password-confirm"
                type="password"
                value={resetConfirm}
                onChange={(e) => setResetConfirm(e.target.value)}
                placeholder="Re-enter the new password"
                minLength={8}
                required
                autoComplete="new-password"
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setResetTarget(null)}
                disabled={resetSaving}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={resetSaving}>
                {resetSaving ? (
                  <>
                    <CircleNotch className="h-4 w-4 animate-spin" /> Saving.
                  </>
                ) : (
                  "Reset password"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={open} onOpenChange={(next) => !saving && setOpen(next)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {editing ? `Edit ${editing.name}` : "Add user"}
            </DialogTitle>
            <DialogDescription>
              {editing
                ? "Update this user's profile, role, department or password."
                : "Create a workspace account and set its initial password."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="mt-4 space-y-4">
            {formError && (
              <div
                className="rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive"
                role="alert"
              >
                {formError}
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="user-name">Full name</Label>
                <Input
                  id="user-name"
                  value={form.name}
                  onChange={(e) =>
                    setForm({ ...form, name: e.target.value })
                  }
                  placeholder="Ngozi Eze"
                  required
                  minLength={2}
                  maxLength={200}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="user-email">Email</Label>
                <Input
                  id="user-email"
                  type="email"
                  value={form.email}
                  onChange={(e) =>
                    setForm({ ...form, email: e.target.value })
                  }
                  placeholder="ngozi@company.com"
                  required
                  maxLength={320}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="user-role">Role</Label>
                <Select
                  id="user-role"
                  value={form.role}
                  onChange={(e) =>
                    setForm({ ...form, role: e.target.value })
                  }
                  disabled={roleLocked}
                  className="h-10"
                >
                  {editing?.role === "owner" && (
                    <option value="owner">Owner</option>
                  )}
                  {ROLE_OPTIONS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </Select>
                {roleLocked && (
                  <p className="text-[11px] text-muted-foreground">
                    {editing?.role === "owner"
                      ? "The workspace owner's role cannot be changed."
                      : "You cannot change your own role."}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="user-title">Job title</Label>
                <Input
                  id="user-title"
                  value={form.title}
                  onChange={(e) =>
                    setForm({ ...form, title: e.target.value })
                  }
                  placeholder="Support Lead"
                  maxLength={150}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="user-department">Department</Label>
                <Select
                  id="user-department"
                  value={form.departmentId}
                  onChange={(e) =>
                    setForm({ ...form, departmentId: e.target.value })
                  }
                  className="h-10"
                >
                  <option value="">No department</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
                {form.role === "agent" && departments.length === 0 && (
                  <p className="text-[11px] text-muted-foreground">
                    Agents are assigned to the default department.
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="user-availability">Availability</Label>
                <Select
                  id="user-availability"
                  value={form.availability}
                  onChange={(e) =>
                    setForm({ ...form, availability: e.target.value })
                  }
                  className="h-10"
                >
                  {AVAILABILITY_OPTIONS.map((a) => (
                    <option key={a.value} value={a.value}>
                      {a.label}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="user-password">
                {editing ? "New password" : "Password"}
              </Label>
              <Input
                id="user-password"
                type="password"
                value={form.password}
                onChange={(e) =>
                  setForm({ ...form, password: e.target.value })
                }
                placeholder={
                  editing
                    ? "Leave blank to keep the current password"
                    : "At least 8 characters"
                }
                required={!editing}
                minLength={editing && !form.password ? undefined : 8}
                autoComplete="new-password"
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? (
                  <>
                    <CircleNotch className="h-4 w-4 animate-spin" /> Saving…
                  </>
                ) : editing ? (
                  "Save changes"
                ) : (
                  "Create user"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
