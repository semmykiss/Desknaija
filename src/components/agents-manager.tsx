"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { api } from "@/lib/api-client";
import { cn, initials } from "@/lib/utils";
import { UserPlus, Trash2, Copy, Check, Users, Loader2, ShieldCheck } from "lucide-react";
import { PageHeader } from "@/components/page-header";

type Agent = {
  id: string; name: string; email: string; role: string; title: string | null;
  availability: string; openCount: number; resolvedCount: number;
};
type Team = { id: string; name: string; description: string | null; departmentId?: string | null; isActive?: boolean; memberIds: string[] };
type Department = { id: string; name: string; isActive: boolean };

const AVAILABILITY_STYLE: Record<string, string> = {
  online: "bg-success/15 text-success",
  away: "bg-warning/15 text-warning",
  offline: "bg-muted text-muted-foreground",
};

export function AgentsManager({ agents, teams, departments = [], currentUserId }: { agents: Agent[]; teams: Team[]; departments?: Department[]; currentUserId: string }) {
  const router = useRouter();
  const [invite, setInvite] = useState({ name: "", email: "", role: "agent", title: "" });
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteError, setInviteError] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [copied, setCopied] = useState(false);
  const activeDepartments = departments.filter((d) => d.isActive);
  const [teamForm, setTeamForm] = useState({ name: "", description: "", departmentId: "" });
  const [teamBusy, setTeamBusy] = useState(false);
  const [busyId, setBusyId] = useState("");

  async function sendInvite(e: React.FormEvent) {
    e.preventDefault();
    setInviteBusy(true);
    setInviteError("");
    setInviteLink("");
    try {
      const res = await api<{ link?: string; emailStatus: string }>("/api/agents/invite", { method: "POST", body: invite });
      if (res.link) setInviteLink(res.link);
      else setInviteLink("");
      setInvite({ name: "", email: "", role: "agent", title: "" });
      router.refresh();
    } catch (e: any) {
      setInviteError(e.message ?? "Could not send invitation");
    } finally {
      setInviteBusy(false);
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
    if (!confirm("Deactivate this member? Their tickets stay; their history is preserved and they can be reactivated from Organisation.")) return;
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
      const departmentId = teamForm.departmentId || activeDepartments[0]?.id || "";
      await api("/api/manage/teams", { method: "POST", body: { ...teamForm, departmentId, memberIds: [] } });
      setTeamForm({ name: "", description: "", departmentId: "" });
      router.refresh();
    } finally {
      setTeamBusy(false);
    }
  }

  async function toggleMember(team: Team, userId: string) {
    const memberIds = team.memberIds.includes(userId) ? team.memberIds.filter((x) => x !== userId) : [...team.memberIds, userId];
    setBusyId(team.id);
    try {
      await api(`/api/manage/teams/${team.id}`, { method: "PATCH", body: { memberIds } });
      router.refresh();
    } finally {
      setBusyId("");
    }
  }

  async function deleteTeam(id: string) {
    if (!confirm("Deactivate this group? Tickets keep their history and the group stays visible on old tickets.")) return;
    setBusyId(id);
    try {
      await api(`/api/manage/teams/${id}`, { method: "PATCH", body: { isActive: false } });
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
            <CardTitle className="flex items-center gap-2"><Users className="h-4 w-4" /> Team members</CardTitle>
            <CardDescription>{agents.length} member{agents.length === 1 ? "" : "s"} with support access</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="divide-y">
              {agents.map((a) => {
                const isSelf = a.id === currentUserId;
                const busy = busyId === a.id;
                return (
                  <div key={a.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <div className="relative">
                        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">{initials(a.name)}</div>
                        <span className={cn("absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white", a.availability === "online" ? "bg-success" : a.availability === "away" ? "bg-warning" : "bg-border")} />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{a.name} {isSelf && <span className="text-xs font-normal text-muted-foreground">(you)</span>}</p>
                        <p className="truncate text-xs text-muted-foreground">{a.email}{a.title ? ` · ${a.title}` : ""}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{a.openCount} active · {a.resolvedCount} resolved</p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-1 text-xs font-medium text-foreground/80" title="Change roles from Organisation → Roles">
                        {a.role === "owner" ? <><ShieldCheck className="h-3 w-3" /> Owner</> : a.role}</span>
                      <Select
                        value={a.availability}
                        onChange={(e) => updateAgent(a.id, { availability: e.target.value })}
                        disabled={busy}
                        className={cn("h-8 w-28 border-0 text-xs font-medium", AVAILABILITY_STYLE[a.availability])}
                      >
                        <option value="online">Online</option>
                        <option value="away">Away</option>
                        <option value="offline">Offline</option>
                      </Select>
                      {!isSelf && a.role !== "owner" && (
                        <button onClick={() => removeAgent(a.id)} disabled={busy} className="rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" title="Remove agent">
                          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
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
            <CardTitle className="flex items-center gap-2"><UserPlus className="h-4 w-4" /> Invite an agent</CardTitle>
            <CardDescription>They'll get a link to set their password and join the workspace.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={sendInvite} className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="inv-name">Full name</Label>
                <Input id="inv-name" value={invite.name} onChange={(e) => setInvite({ ...invite, name: e.target.value })} placeholder="Ngozi Eze" required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="inv-email">Work email</Label>
                <Input id="inv-email" type="email" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} placeholder="ngozi@company.com" required />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="inv-role">Role</Label>
                  <Select id="inv-role" value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value })} className="h-10">
                    <option value="agent">Agent</option>
                    <option value="admin">Admin</option>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="inv-title">Job title</Label>
                  <Input id="inv-title" value={invite.title} onChange={(e) => setInvite({ ...invite, title: e.target.value })} placeholder="Support Lead" />
                </div>
              </div>
              {inviteError && <p className="text-sm text-destructive">{inviteError}</p>}
              <Button type="submit" variant="brand" className="w-full" disabled={inviteBusy}>
                {inviteBusy && <Loader2 className="h-4 w-4 animate-spin" />} Send invitation
              </Button>
            </form>
            {inviteLink && (
              <div className="mt-4 rounded-lg border border-success/20 bg-success/10 p-3">
                <p className="text-xs font-medium text-success">Invitation created — email is in demo (stub) mode, so share this link:</p>
                <div className="mt-2 flex items-center gap-2">
                  <code className="min-w-0 flex-1 truncate rounded bg-card px-2 py-1.5 text-[11px] text-success">{inviteLink}</code>
                  <button onClick={copyLink} className="rounded-md bg-success p-1.5 text-white hover:bg-success" title="Copy link">
                    {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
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
            <CardDescription>Group agents so automations can route tickets to the right people.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {teams.length === 0 && <p className="text-sm text-muted-foreground">No teams yet. Create one on the right.</p>}
            {teams.map((t) => (
              <div key={t.id} className="rounded-xl border p-4">
                <div className="mb-3 flex items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">{t.name}</p>
                    {t.description && <p className="text-xs text-muted-foreground">{t.description}</p>}
                  </div>
                  <button onClick={() => deleteTeam(t.id)} disabled={busyId === t.id} className="rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" title="Delete team">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <p className="mb-2 text-xs font-medium text-muted-foreground">Members ({t.memberIds.length})</p>
                <div className="flex flex-wrap gap-2">
                  {agents.map((a) => {
                    const member = t.memberIds.includes(a.id);
                    return (
                      <button
                        key={a.id}
                        onClick={() => toggleMember(t, a.id)}
                        disabled={busyId === t.id}
                        className={cn(
                          "rounded-full border px-2.5 py-1 text-xs font-medium transition",
                          member ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:border-input"
                        )}
                      >
                        {member ? "✓ " : "+ "}{a.name}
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
                <Input id="team-name" value={teamForm.name} onChange={(e) => setTeamForm({ ...teamForm, name: e.target.value })} placeholder="Billing Support" required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="team-desc">Description</Label>
                <Input id="team-desc" value={teamForm.description} onChange={(e) => setTeamForm({ ...teamForm, description: e.target.value })} placeholder="Handles payments & refunds" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="team-dept">Department</Label>
                <Select
                  id="team-dept"
                  value={teamForm.departmentId || activeDepartments[0]?.id || ""}
                  onChange={(e) => setTeamForm({ ...teamForm, departmentId: e.target.value })}
                  className="h-10"
                >
                  {activeDepartments.map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </Select>
              </div>
              <Button type="submit" variant="outline" className="w-full" disabled={teamBusy}>
                {teamBusy && <Loader2 className="h-4 w-4 animate-spin" />} Create team
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
