"use client";

import { useState } from "react";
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
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ModuleAccessPicker } from "@/components/module-access-picker";
import {
  ACCESS_MODULES,
  MODULE_PRESETS,
  type ModuleSelection,
} from "@/lib/authz/modules";
import { api } from "@/lib/api-client";
import { cn, initials } from "@/lib/utils";
import {
  UserPlus,
  Trash,
  Copy,
  Check,
  Users,
  CircleNotch,
  ShieldCheck,
  Stack,
  ArrowUUpLeft,
} from "@phosphor-icons/react/ssr";
import { PageHeader } from "@/components/page-header";

type ModuleAccess = {
  userId: string;
  modules: ModuleSelection[];
  jobDescription: string | null;
  hasCustomProfile: boolean;
  effectivePermissions: string[];
  updatedAt: string | null;
};

type Agent = {
  id: string;
  name: string;
  email: string;
  role: string;
  title: string | null;
  availability: string;
  openCount: number;
  resolvedCount: number;
  moduleAccess?: ModuleAccess | null;
};
type Team = {
  id: string;
  name: string;
  description: string | null;
  departmentId?: string | null;
  isActive?: boolean;
  memberIds: string[];
};
type Department = { id: string; name: string; isActive: boolean };

const AVAILABILITY_STYLE: Record<string, string> = {
  online: "bg-success/15 text-success",
  away: "bg-warning/15 text-warning",
  offline: "bg-muted text-muted-foreground",
};

export function AgentsManager({
  agents,
  teams,
  departments = [],
  currentUserId,
  canManageModules = false,
}: {
  agents: Agent[];
  teams: Team[];
  departments?: Department[];
  currentUserId: string;
  canManageModules?: boolean;
}) {
  const router = useRouter();
  const [invite, setInvite] = useState({
    name: "",
    email: "",
    role: "agent",
    title: "",
    moduleMode: "default",
    jobDescription: "",
  });
  const [inviteModules, setInviteModules] = useState<ModuleSelection[]>([]);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteError, setInviteError] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [copied, setCopied] = useState(false);
  const [accessAgent, setAccessAgent] = useState<Agent | null>(null);
  const [accessModules, setAccessModules] = useState<ModuleSelection[]>([]);
  const [accessJobDescription, setAccessJobDescription] = useState("");
  const [accessPreset, setAccessPreset] = useState("");
  const [accessBusy, setAccessBusy] = useState(false);
  const [accessResetBusy, setAccessResetBusy] = useState(false);
  const [accessError, setAccessError] = useState("");
  const activeDepartments = departments.filter((d) => d.isActive);
  const [teamForm, setTeamForm] = useState({
    name: "",
    description: "",
    departmentId: "",
  });
  const [teamBusy, setTeamBusy] = useState(false);
  const [busyId, setBusyId] = useState("");

  function applyInviteModuleMode(mode: string) {
    setInvite((prev) => ({ ...prev, moduleMode: mode }));
    if (mode === "default") {
      setInviteModules([]);
      return;
    }
    if (mode.startsWith("preset:")) {
      const preset = MODULE_PRESETS.find(
        (p) => p.key === mode.slice("preset:".length),
      );
      setInviteModules(preset ? preset.modules.map((m) => ({ ...m })) : []);
    }
    // "custom" keeps the current selection (e.g. a preset being fine-tuned).
  }

  async function sendInvite(e: React.FormEvent) {
    e.preventDefault();
    setInviteBusy(true);
    setInviteError("");
    setInviteLink("");
    try {
      const payload: Record<string, unknown> = {
        name: invite.name,
        email: invite.email,
        role: invite.role,
        title: invite.title,
      };
      if (invite.moduleMode !== "default") {
        payload.modules = inviteModules;
        if (invite.jobDescription.trim()) {
          payload.jobDescription = invite.jobDescription.trim();
        }
      }
      const res = await api<{ link?: string; emailStatus: string }>(
        "/api/agents/invite",
        { method: "POST", body: payload },
      );
      if (res.link) setInviteLink(res.link);
      else setInviteLink("");
      setInvite({
        name: "",
        email: "",
        role: "agent",
        title: "",
        moduleMode: "default",
        jobDescription: "",
      });
      setInviteModules([]);
      router.refresh();
    } catch (e: any) {
      setInviteError(e.message ?? "Could not send invitation");
    } finally {
      setInviteBusy(false);
    }
  }

  function openModuleAccess(agent: Agent) {
    setAccessAgent(agent);
    setAccessModules(
      (agent.moduleAccess?.modules ?? []).map((m) => ({ ...m })),
    );
    setAccessJobDescription(agent.moduleAccess?.jobDescription ?? "");
    setAccessPreset("");
    setAccessError("");
  }

  function applyAccessPreset(key: string) {
    setAccessPreset(key);
    const preset = MODULE_PRESETS.find((p) => p.key === key);
    if (preset) setAccessModules(preset.modules.map((m) => ({ ...m })));
  }

  async function saveModuleAccess() {
    if (!accessAgent) return;
    setAccessBusy(true);
    setAccessError("");
    try {
      await api(`/api/agents/${accessAgent.id}/modules`, {
        method: "PUT",
        body: {
          modules: accessModules,
          jobDescription: accessJobDescription.trim() || null,
        },
      });
      setAccessAgent(null);
      router.refresh();
    } catch (e: any) {
      setAccessError(e.message ?? "Could not save module access");
    } finally {
      setAccessBusy(false);
    }
  }

  async function resetModuleAccess() {
    if (!accessAgent) return;
    if (
      !confirm(
        `Reset ${accessAgent.name}'s module access to their role defaults?`,
      )
    )
      return;
    setAccessResetBusy(true);
    setAccessError("");
    try {
      await api(`/api/agents/${accessAgent.id}/modules`, {
        method: "DELETE",
      });
      setAccessAgent(null);
      router.refresh();
    } catch (e: any) {
      setAccessError(e.message ?? "Could not reset module access");
    } finally {
      setAccessResetBusy(false);
    }
  }

  async function updateAgent(id: string, changes: Record<string, unknown>) {
    setBusyId(id);
    try {
      await api(`/api/agents/${id}`, { method: "PATCH", body: changes });
      router.refresh();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusyId("");
    }
  }

  async function removeAgent(id: string) {
    if (
      !confirm(
        "Deactivate this member? Their tickets stay; their history is preserved and they can be reactivated from Organisation.",
      )
    )
      return;
    setBusyId(id);
    try {
      await api(`/api/agents/${id}`, { method: "DELETE" });
      router.refresh();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusyId("");
    }
  }

  async function createTeam(e: React.FormEvent) {
    e.preventDefault();
    if (!teamForm.name.trim()) return;
    setTeamBusy(true);
    try {
      const departmentId =
        teamForm.departmentId || activeDepartments[0]?.id || "";
      await api("/api/manage/teams", {
        method: "POST",
        body: { ...teamForm, departmentId, memberIds: [] },
      });
      setTeamForm({ name: "", description: "", departmentId: "" });
      router.refresh();
    } finally {
      setTeamBusy(false);
    }
  }

  async function toggleMember(team: Team, userId: string) {
    const memberIds = team.memberIds.includes(userId)
      ? team.memberIds.filter((x) => x !== userId)
      : [...team.memberIds, userId];
    setBusyId(team.id);
    try {
      await api(`/api/manage/teams/${team.id}`, {
        method: "PATCH",
        body: { memberIds },
      });
      router.refresh();
    } finally {
      setBusyId("");
    }
  }

  async function deleteTeam(id: string) {
    if (
      !confirm(
        "Deactivate this group? Tickets keep their history and the group stays visible on old tickets.",
      )
    )
      return;
    setBusyId(id);
    try {
      await api(`/api/manage/teams/${id}`, {
        method: "PATCH",
        body: { isActive: false },
      });
      router.refresh();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusyId("");
    }
  }

  function copyLink() {
    navigator.clipboard.writeText(inviteLink).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Agents & Teams"
        subtitle="Manage who handles support, their availability, and how they're grouped."
        icon={<Users className="h-5 w-5" />}
      />

      <div className="grid gap-6 xl:grid-cols-3">
        {/* Agents */}
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Users className="h-4 w-4" /> Team members
            </CardTitle>
            <CardDescription>
              {agents.length} member{agents.length === 1 ? "" : "s"} with
              support access
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="divide-y">
              {agents.map((a) => {
                const isSelf = a.id === currentUserId;
                const busy = busyId === a.id;
                const customAccess = a.moduleAccess?.hasCustomProfile === true;
                const activeModules = a.moduleAccess?.modules ?? [];
                const moduleTitle = activeModules
                  .map(
                    (m) =>
                      `${ACCESS_MODULES.find((d) => d.key === m.key)?.label ?? m.key} (${m.level})`,
                  )
                  .join(", ");
                return (
                  <div
                    key={a.id}
                    className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <div className="relative">
                        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
                          {initials(a.name)}
                        </div>
                        <span
                          className={cn(
                            "absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded border-2 border-card",
                            a.availability === "online"
                              ? "bg-success"
                              : a.availability === "away"
                                ? "bg-warning"
                                : "bg-border",
                          )}
                        />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">
                          {a.name}{" "}
                          {isSelf && (
                            <span className="text-xs font-normal text-muted-foreground">
                              (you)
                            </span>
                          )}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {a.email}
                          {a.title ? ` · ${a.title}` : ""}
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {a.openCount} active · {a.resolvedCount} resolved
                        </p>
                        <p
                          className="mt-0.5 truncate text-[11px] text-muted-foreground"
                          title={moduleTitle || "No modules selected"}
                        >
                          {customAccess
                            ? `${activeModules.length} assigned module${activeModules.length === 1 ? "" : "s"}${a.moduleAccess?.jobDescription ? ` · ${a.moduleAccess.jobDescription}` : ""}`
                            : `Role default modules (${activeModules.length})`}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-1 text-xs font-medium text-foreground/80"
                        title="Change roles from Organisation > Roles & access"
                      >
                        {a.role === "owner" ? (
                          <>
                            <ShieldCheck className="h-3 w-3" /> Owner
                          </>
                        ) : (
                          a.role
                        )}
                      </span>
                      {customAccess && (
                        <Badge variant="info" size="sm" title={moduleTitle}>
                          Job modules
                        </Badge>
                      )}
                      {canManageModules && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => openModuleAccess(a)}
                          title="Assign modules based on job description"
                        >
                          <Stack className="h-3.5 w-3.5" /> Modules
                        </Button>
                      )}
                      <Select
                        value={a.availability}
                        onChange={(e) =>
                          updateAgent(a.id, { availability: e.target.value })
                        }
                        disabled={busy}
                        className={cn(
                          "h-8 w-28 border-0 text-xs font-medium",
                          AVAILABILITY_STYLE[a.availability],
                        )}
                      >
                        <option value="online">Online</option>
                        <option value="away">Away</option>
                        <option value="offline">Offline</option>
                      </Select>
                      {!isSelf && a.role !== "owner" && (
                        <button
                          onClick={() => removeAgent(a.id)}
                          disabled={busy}
                          className="rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          title="Remove agent"
                        >
                          {busy ? (
                            <CircleNotch className="h-4 w-4 animate-spin" />
                          ) : (
                            <Trash className="h-4 w-4" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>

        {/* Invite */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <UserPlus className="h-4 w-4" /> Invite an agent
            </CardTitle>
            <CardDescription>
              They'll get a link to set their password and join the workspace.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={sendInvite} className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="inv-name">Full name</Label>
                <Input
                  id="inv-name"
                  value={invite.name}
                  onChange={(e) =>
                    setInvite({ ...invite, name: e.target.value })
                  }
                  placeholder="Ngozi Eze"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="inv-email">Work email</Label>
                <Input
                  id="inv-email"
                  type="email"
                  value={invite.email}
                  onChange={(e) =>
                    setInvite({ ...invite, email: e.target.value })
                  }
                  placeholder="ngozi@company.com"
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="inv-role">Role</Label>
                  <Select
                    id="inv-role"
                    value={invite.role}
                    onChange={(e) =>
                      setInvite({ ...invite, role: e.target.value })
                    }
                    className="h-10"
                  >
                    <option value="agent">Agent</option>
                    <option value="admin">Admin</option>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="inv-title">Job title</Label>
                  <Input
                    id="inv-title"
                    value={invite.title}
                    onChange={(e) =>
                      setInvite({ ...invite, title: e.target.value })
                    }
                    placeholder="Support Lead"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="inv-modules">Module access</Label>
                <Select
                  id="inv-modules"
                  value={invite.moduleMode}
                  onChange={(e) => applyInviteModuleMode(e.target.value)}
                  className="h-10"
                >
                  <option value="default">Role default permissions</option>
                  <optgroup label="Start from a job description">
                    {MODULE_PRESETS.map((preset) => (
                      <option key={preset.key} value={`preset:${preset.key}`}>
                        {preset.label}
                      </option>
                    ))}
                  </optgroup>
                  <option value="custom">Custom modules</option>
                </Select>
                <p className="text-[11px] text-muted-foreground">
                  Module access overrides the role's permission bundle while
                  keeping the selected role's scope.
                </p>
              </div>
              {invite.moduleMode !== "default" && (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="inv-job-description">
                      Job description (optional)
                    </Label>
                    <Textarea
                      id="inv-job-description"
                      value={invite.jobDescription}
                      onChange={(e) =>
                        setInvite({
                          ...invite,
                          jobDescription: e.target.value,
                        })
                      }
                      placeholder="e.g. Handles billing tickets and live chat, no admin access."
                      className="min-h-[72px]"
                    />
                  </div>
                  {invite.moduleMode === "custom" ? (
                    <div className="scrollbar-thin max-h-[360px] overflow-y-auto rounded-xl border border-border bg-muted/20 p-3.5">
                      <ModuleAccessPicker
                        value={inviteModules}
                        onChange={setInviteModules}
                        disabled={inviteBusy}
                      />
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/35 px-3.5 py-2.5">
                      <p className="flex items-center gap-2 text-[11px] text-muted-foreground">
                        <Stack className="h-3.5 w-3.5 text-primary" />
                        <span>
                          <span className="font-semibold tabular-nums text-foreground">
                            {inviteModules.length}
                          </span>{" "}
                          module
                          {inviteModules.length === 1 ? "" : "s"} selected from
                          this preset
                        </span>
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7"
                        onClick={() =>
                          setInvite({ ...invite, moduleMode: "custom" })
                        }
                      >
                        Fine-tune
                      </Button>
                    </div>
                  )}
                </>
              )}
              {inviteError && (
                <p className="text-sm text-destructive">{inviteError}</p>
              )}
              <Button
                type="submit"
                variant="brand"
                className="w-full"
                disabled={inviteBusy}
              >
                {inviteBusy && <CircleNotch className="h-4 w-4 animate-spin" />}{" "}
                Send invitation
              </Button>
            </form>
            {inviteLink && (
              <div className="mt-4 rounded-lg border border-success/20 bg-success/10 p-3">
                <p className="text-xs font-medium text-success">
                  Invitation created - email is in demo (stub) mode, so share
                  this link:
                </p>
                <div className="mt-2 flex items-center gap-2">
                  <code className="min-w-0 flex-1 truncate rounded bg-card px-2 py-1.5 text-[11px] text-success">
                    {inviteLink}
                  </code>
                  <button
                    onClick={copyLink}
                    className="rounded-md bg-success p-1.5 text-primary-foreground hover:bg-success"
                    title="Copy link"
                  >
                    {copied ? (
                      <Check className="h-4 w-4" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Teams */}
      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>Teams</CardTitle>
            <CardDescription>
              Group agents so automations can route tickets to the right people.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {teams.length === 0 && (
              <p className="text-sm text-muted-foreground">
                No teams yet. Create one on the right.
              </p>
            )}
            {teams.map((t) => (
              <div key={t.id} className="rounded-xl border p-4">
                <div className="mb-3 flex items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">{t.name}</p>
                    {t.description && (
                      <p className="text-xs text-muted-foreground">
                        {t.description}
                      </p>
                    )}
                  </div>
                  <button
                    onClick={() => deleteTeam(t.id)}
                    disabled={busyId === t.id}
                    className="rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    title="Delete team"
                  >
                    <Trash className="h-4 w-4" />
                  </button>
                </div>
                <p className="mb-2 text-xs font-medium text-muted-foreground">
                  Members ({t.memberIds.length})
                </p>
                <div className="flex flex-wrap gap-2">
                  {agents.map((a) => {
                    const member = t.memberIds.includes(a.id);
                    return (
                      <button
                        key={a.id}
                        onClick={() => toggleMember(t, a.id)}
                        disabled={busyId === t.id}
                        className={cn(
                          "rounded border px-2.5 py-1 text-xs font-medium transition",
                          member
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border text-muted-foreground hover:border-input",
                        )}
                      >
                        {member ? "✓" : "+"}
                        {a.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>New team</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={createTeam} className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="team-name">Team name</Label>
                <Input
                  id="team-name"
                  value={teamForm.name}
                  onChange={(e) =>
                    setTeamForm({ ...teamForm, name: e.target.value })
                  }
                  placeholder="Billing Support"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="team-desc">Description</Label>
                <Input
                  id="team-desc"
                  value={teamForm.description}
                  onChange={(e) =>
                    setTeamForm({ ...teamForm, description: e.target.value })
                  }
                  placeholder="Handles payments & refunds"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="team-dept">Department</Label>
                <Select
                  id="team-dept"
                  value={
                    teamForm.departmentId || activeDepartments[0]?.id || ""
                  }
                  onChange={(e) =>
                    setTeamForm({ ...teamForm, departmentId: e.target.value })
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
                variant="outline"
                className="w-full"
                disabled={teamBusy}
              >
                {teamBusy && <CircleNotch className="h-4 w-4 animate-spin" />}{" "}
                Create team
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

            <Dialog
        open={!!accessAgent}
        onOpenChange={(open) => {
          if (!open && !accessBusy && !accessResetBusy) setAccessAgent(null);
        }}
      >
        <DialogContent className="max-w-3xl gap-0 p-0">
          <div className="relative overflow-hidden border-b border-divider bg-gradient-to-br from-primary/[0.08] via-card to-card px-6 pb-5 pt-6">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-16 -top-20 h-48 w-48 rounded-full bg-primary/10 blur-3xl"
            />
            <DialogHeader className="relative">
              <div className="flex items-start gap-4">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary text-sm font-semibold text-primary-foreground shadow-sm">
                  {accessAgent ? initials(accessAgent.name) : "AM"}
                </span>
                <div className="min-w-0 flex-1 pr-8">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">
                    Agent module access
                  </p>
                  <DialogTitle className="mt-1 truncate">
                    {accessAgent?.name ?? "Module access"}
                  </DialogTitle>
                  <DialogDescription className="mt-1.5">
                    Assign the modules this agent needs for their job
                    description. Module access overrides their role&apos;s
                    permission bundle while keeping each role assignment&apos;s
                    scope (department, group, own or tenant).
                  </DialogDescription>
                  {accessAgent && (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card/80 px-2.5 py-1 text-[11px] font-medium text-foreground">
                        <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                        {accessAgent.role}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {accessAgent.email}
                      </span>
                      {accessAgent.moduleAccess?.hasCustomProfile ? (
                        <Badge variant="info" size="sm">
                          Custom profile
                        </Badge>
                      ) : (
                        <Badge variant="secondary" size="sm">
                          Role defaults
                        </Badge>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </DialogHeader>
          </div>

          {accessAgent && (
            <div className="space-y-5 px-6 py-5">
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                <div className="space-y-1.5">
                  <Label htmlFor="access-preset">
                    Start from a job description
                  </Label>
                  <Select
                    id="access-preset"
                    value={accessPreset}
                    onChange={(e) => applyAccessPreset(e.target.value)}
                    disabled={accessBusy || accessResetBusy}
                    className="h-10"
                  >
                    <option value="">Choose a preset...</option>
                    {MODULE_PRESETS.map((preset) => (
                      <option key={preset.key} value={preset.key}>
                        {preset.label}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="flex items-center gap-3 rounded-xl border border-border bg-muted/35 px-3.5 py-2.5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Stack className="h-4 w-4" weight="duotone" />
                  </span>
                  <div>
                    <p className="text-sm font-semibold leading-none tabular-nums text-foreground">
                      {accessModules.length} module
                      {accessModules.length === 1 ? "" : "s"}
                    </p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      {accessAgent.moduleAccess?.hasCustomProfile
                        ? "Custom profile active"
                        : "Currently using role defaults"}
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="access-jd">Job description</Label>
                <Textarea
                  id="access-jd"
                  value={accessJobDescription}
                  onChange={(e) => setAccessJobDescription(e.target.value)}
                  placeholder="Describe what this agent is responsible for..."
                  disabled={accessBusy || accessResetBusy}
                />
              </div>

              <div className="scrollbar-thin max-h-[44dvh] overflow-y-auto rounded-xl border border-border bg-muted/20 p-3.5">
                <ModuleAccessPicker
                  value={accessModules}
                  onChange={setAccessModules}
                  disabled={accessBusy || accessResetBusy}
                />
              </div>

              <p className="flex items-start gap-2 rounded-xl border border-border bg-muted/25 px-3.5 py-2.5 text-xs text-muted-foreground">
                <Stack className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                Saving applies these modules within this agent&apos;s assigned
                role scopes. Reset restores the permissions bundled with their
                roles.
              </p>

              {accessError && (
                <p className="rounded-lg border border-destructive/25 bg-destructive/[0.07] px-3 py-2 text-sm text-destructive">
                  {accessError}
                </p>
              )}
            </div>
          )}

          <DialogFooter className="sticky bottom-0 z-10 mt-0 border-t border-divider bg-muted/20 px-6 py-4 backdrop-blur">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setAccessAgent(null)}
              disabled={accessBusy || accessResetBusy}
            >
              Cancel
            </Button>
            {accessAgent?.moduleAccess?.hasCustomProfile && (
              <Button
                type="button"
                variant="outline"
                onClick={resetModuleAccess}
                disabled={accessBusy || accessResetBusy}
              >
                {accessResetBusy ? (
                  <CircleNotch className="h-4 w-4 animate-spin" />
                ) : (
                  <ArrowUUpLeft className="h-4 w-4" />
                )}{" "}
                Reset to role default
              </Button>
            )}
            <Button
              type="button"
              variant="brand"
              onClick={saveModuleAccess}
              disabled={accessBusy || accessResetBusy || !accessAgent}
            >
              {accessBusy && <CircleNotch className="h-4 w-4 animate-spin" />}{" "}
              Save modules
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
