"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import { cn, formatRelative } from "@/lib/utils";
import {
  WarningCircle,
  Check,
  GitBranch,
  CircleNotch,
  Plus,
  FloppyDisk,
  Trash,
} from "@phosphor-icons/react/ssr";

export type FlowOptionDraft = {
  label: string;
  next: string;
  action: "" | "handoff" | "end" | "message";
  reply: string;
};

export type FlowNodeDraft = {
  id: string;
  title: string;
  message: string;
  terminal: boolean;
  handoff: boolean;
  options: FlowOptionDraft[];
};

export type ChatFlowRecord = {
  id: string;
  name: string;
  description: string | null;
  welcomeMessage: string | null;
  isActive: boolean;
  position: number;
  nodes: Array<{
    id: string;
    title?: string;
    message: string;
    terminal?: boolean;
    handoff?: boolean;
    options?: Array<{
      label: string;
      next?: string | null;
      action?: string;
      reply?: string;
    }>;
  }>;
  updatedAt: string;
};

function emptyNode(index: number): FlowNodeDraft {
  return {
    id: index === 0 ? "start" : `node-${index + 1}`,
    title: "",
    message: "",
    terminal: false,
    handoff: false,
    options: [],
  };
}

function emptyOption(): FlowOptionDraft {
  return { label: "", next: "", action: "", reply: "" };
}

function draftFrom(flow?: ChatFlowRecord) {
  const nodes: FlowNodeDraft[] = flow
    ? flow.nodes.map((n) => ({
        id: n.id,
        title: n.title ?? "",
        message: n.message,
        terminal: !!n.terminal,
        handoff: !!n.handoff,
        options: (n.options ?? []).map((o) => ({
          label: o.label,
          next: o.next ?? "",
          action: (o.action as FlowOptionDraft["action"]) ?? "",
          reply: o.reply ?? "",
        })),
      }))
    : [
        {
          id: "start",
          title: "Welcome",
          message: "Hi! What can we help you with today?",
          terminal: false,
          handoff: false,
          options: [
            {
              label: "Talk to an agent",
              next: "",
              action: "handoff",
              reply: "",
            },
            {
              label: "Browse help articles",
              next: "",
              action: "end",
              reply: "",
            },
          ],
        },
      ];
  return {
    name: flow?.name ?? "",
    description: flow?.description ?? "",
    welcomeMessage: flow?.welcomeMessage ?? "",
    isActive: flow?.isActive ?? true,
    position: flow?.position ?? 0,
    nodes,
  };
}

function payloadOf(draft: ReturnType<typeof draftFrom>) {
  return {
    name: draft.name.trim(),
    description: draft.description.trim() || null,
    welcomeMessage: draft.welcomeMessage.trim() || null,
    isActive: draft.isActive,
    position: Number.isFinite(draft.position) ? draft.position : 0,
    nodes: draft.nodes.map((n) => ({
      id: n.id.trim() || undefined,
      title: n.title.trim() || undefined,
      message: n.message.trim(),
      terminal: n.terminal || undefined,
      handoff: n.handoff || undefined,
      options: n.options.length
        ? n.options.map((o) => ({
            label: o.label.trim(),
            next: o.next || null,
            action: o.action || undefined,
            reply: o.reply.trim() || undefined,
          }))
        : undefined,
    })),
  };
}

export function ChatFlowsManager({
  flows,
  canManage,
}: {
  flows: ChatFlowRecord[];
  canManage: boolean;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(
    flows[0]?.id ?? "new",
  );
  const selected =
    selectedId === "new" ? undefined : flows.find((f) => f.id === selectedId);

  return (
    <div className="grid gap-5 xl:grid-cols-[300px_minmax(0,1fr)]">
      <aside className="space-y-3">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <GitBranch className="h-4 w-4" /> Guided flows
            </CardTitle>
            <CardDescription>
              Decision-tree walkthroughs offered to widget visitors before they
              chat.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-1.5">
            {flows.length === 0 && (
              <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                No flows yet. Create one to guide visitors to the right answer.
              </p>
            )}
            {flows.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setSelectedId(f.id)}
                className={cn(
                  "flex w-full items-start justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors",
                  selectedId === f.id
                    ? "border-primary/40 bg-primary/5"
                    : "border-transparent hover:border-border hover:bg-muted/40",
                )}
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">
                    {f.name}
                  </span>
                  <span className="block text-[11px] text-muted-foreground">
                    {f.nodes.length} node{f.nodes.length === 1 ? "" : "s"} •
                    position {f.position}
                  </span>
                </span>
                {f.isActive ? (
                  <Badge variant="success" className="shrink-0 text-[10px]">
                    Live
                  </Badge>
                ) : (
                  <Badge variant="secondary" className="shrink-0 text-[10px]">
                    Off
                  </Badge>
                )}
              </button>
            ))}
            {canManage && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2 w-full gap-1.5 text-xs"
                onClick={() => setSelectedId("new")}
              >
                <Plus className="h-3.5 w-3.5" /> New flow
              </Button>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="space-y-1.5 p-4 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">
              How visitors see flows
            </p>
            <p>
              Active flows appear as topic cards in the chat widget after
              pre-chat. Options can jump to another node, show a quick reply,
              end the flow or hand off to a live agent. The widget also offers
              knowledge-base quick answers.
            </p>
          </CardContent>
        </Card>
      </aside>

      <FlowEditor
        key={selected?.id ?? "new"}
        flow={selected}
        canManage={canManage}
        onCreated={(id) => setSelectedId(id)}
      />
    </div>
  );
}

function FlowEditor({
  flow,
  canManage,
  onCreated,
}: {
  flow?: ChatFlowRecord;
  canManage: boolean;
  onCreated: (id: string) => void;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState(() => draftFrom(flow));
  const [busy, setBusy] = useState("");
  const [flash, setFlash] = useState<{ ok: boolean; message: string } | null>(
    null,
  );

  function patch(part: Partial<typeof draft>) {
    setDraft((d) => ({ ...d, ...part }));
    setFlash(null);
  }
  function patchNode(i: number, part: Partial<FlowNodeDraft>) {
    setDraft((d) => ({
      ...d,
      nodes: d.nodes.map((n, idx) => (idx === i ? { ...n, ...part } : n)),
    }));
    setFlash(null);
  }
  function patchOption(i: number, oi: number, part: Partial<FlowOptionDraft>) {
    setDraft((d) => ({
      ...d,
      nodes: d.nodes.map((n, idx) =>
        idx === i
          ? {
              ...n,
              options: n.options.map((o, j) =>
                j === oi ? { ...o, ...part } : o,
              ),
            }
          : n,
      ),
    }));
    setFlash(null);
  }
  function addNode() {
    setDraft((d) => ({ ...d, nodes: [...d.nodes, emptyNode(d.nodes.length)] }));
    setFlash(null);
  }
  function removeNode(i: number) {
    const removedId = draft.nodes[i]?.id;
    setDraft((d) => ({
      ...d,
      nodes: d.nodes
        .filter((_, idx) => idx !== i)
        .map((n) => ({
          ...n,
          options: n.options.map((o) =>
            o.next === removedId ? { ...o, next: "" } : o,
          ),
        })),
    }));
    setFlash(null);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!canManage || busy) return;
    setBusy("save");
    setFlash(null);
    try {
      const body = payloadOf(draft);
      if (flow) {
        await api(`/api/manage/chat-flows/${flow.id}`, {
          method: "PATCH",
          body,
        });
        setFlash({
          ok: true,
          message: "Flow saved. Changes appear in the widget on next load.",
        });
      } else {
        const res = await api<{ flow: { id: string } }>(
          "/api/manage/chat-flows",
          { method: "POST", body },
        );
        setFlash({ ok: true, message: "Flow created." });
        onCreated(res.flow.id);
      }
      router.refresh();
    } catch (err: any) {
      setFlash({ ok: false, message: err?.message ?? "Could not save flow" });
    } finally {
      setBusy("");
    }
  }

  async function remove() {
    if (!flow || !canManage || busy) return;
    if (
      !window.confirm(
        `Delete flow"${flow.name}"? Visitors will no longer see it.`,
      )
    )
      return;
    setBusy("delete");
    setFlash(null);
    try {
      await api(`/api/manage/chat-flows/${flow.id}`, { method: "DELETE" });
      router.refresh();
    } catch (err: any) {
      setFlash({ ok: false, message: err?.message ?? "Could not delete flow" });
      setBusy("");
    }
  }

  const nodeIds = draft.nodes.map((n) => n.id).filter(Boolean);

  return (
    <form onSubmit={save} className="space-y-5">
      {flash && (
        <div
          role="status"
          className={
            flash.ok
              ? "flex items-center gap-2 rounded-xl border border-success/30 bg-success/10 px-4 py-2.5 text-sm text-success"
              : "flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
          }
        >
          {flash.ok ? (
            <Check className="h-4 w-4 shrink-0" />
          ) : (
            <WarningCircle className="h-4 w-4 shrink-0" />
          )}{" "}
          {flash.message}
        </div>
      )}

      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 space-y-0">
          <div>
            <CardTitle className="text-base">
              {flow ? flow.name : "New guided flow"}
            </CardTitle>
            <CardDescription suppressHydrationWarning>
              {flow
                ? `Last updated ${formatRelative(new Date(flow.updatedAt))}`
                : "Give the flow a name and build its conversation nodes."}
            </CardDescription>
          </div>
          {flow && canManage && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="gap-1.5 text-xs text-destructive hover:text-destructive"
              disabled={busy === "delete"}
              onClick={() => void remove()}
            >
              {busy === "delete" ? (
                <CircleNotch className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash className="h-3.5 w-3.5" />
              )}{" "}
              Delete flow
            </Button>
          )}
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="cf-name">Flow name</Label>
            <Input
              id="cf-name"
              value={draft.name}
              onChange={(e) => patch({ name: e.target.value })}
              placeholder="Billing questions"
              required
              minLength={2}
              maxLength={150}
              disabled={!canManage}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="cf-position">Display order</Label>
              <Input
                id="cf-position"
                type="number"
                min={0}
                value={draft.position}
                onChange={(e) =>
                  patch({ position: Math.max(0, Number(e.target.value) || 0) })
                }
                disabled={!canManage}
              />
            </div>
            <label className="flex items-end gap-2 pb-2.5 text-sm">
              <input
                type="checkbox"
                checked={draft.isActive}
                onChange={(e) => patch({ isActive: e.target.checked })}
                disabled={!canManage}
              />
              Active in widget
            </label>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="cf-description">
              Short description (shown on the topic card)
            </Label>
            <Input
              id="cf-description"
              value={draft.description}
              onChange={(e) => patch({ description: e.target.value })}
              maxLength={500}
              disabled={!canManage}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="cf-welcome">
              Welcome message when the flow opens (optional)
            </Label>
            <Input
              id="cf-welcome"
              value={draft.welcomeMessage}
              onChange={(e) => patch({ welcomeMessage: e.target.value })}
              maxLength={500}
              disabled={!canManage}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">Nodes</CardTitle>
            <CardDescription>
              The first node is the entry point. Options can jump to any node
              id.
            </CardDescription>
          </div>
          {canManage && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5 text-xs"
              onClick={addNode}
            >
              <Plus className="h-3.5 w-3.5" /> Add node
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          {draft.nodes.map((n, i) => (
            <div
              key={i}
              className="space-y-3 rounded-xl border border-border/70 bg-muted/15 p-3.5"
            >
              <div className="flex flex-wrap items-start gap-2">
                <div className="w-36 space-y-1">
                  <Label
                    htmlFor={`cf-n-id-${i}`}
                    className="text-[11px] text-muted-foreground"
                  >
                    Node id
                  </Label>
                  <Input
                    id={`cf-n-id-${i}`}
                    value={n.id}
                    onChange={(e) => patchNode(i, { id: e.target.value })}
                    className="h-9 font-mono text-xs"
                    disabled={!canManage}
                  />
                </div>
                <div className="min-w-[10rem] flex-1 space-y-1">
                  <Label
                    htmlFor={`cf-n-title-${i}`}
                    className="text-[11px] text-muted-foreground"
                  >
                    Title (optional)
                  </Label>
                  <Input
                    id={`cf-n-title-${i}`}
                    value={n.title}
                    onChange={(e) => patchNode(i, { title: e.target.value })}
                    maxLength={120}
                    className="h-9"
                    disabled={!canManage}
                  />
                </div>
                <div className="flex items-center gap-3 pt-5">
                  <label className="inline-flex items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={n.terminal}
                      onChange={(e) =>
                        patchNode(i, { terminal: e.target.checked })
                      }
                      disabled={!canManage}
                    />
                    Terminal
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={n.handoff}
                      onChange={(e) =>
                        patchNode(i, { handoff: e.target.checked })
                      }
                      disabled={!canManage}
                    />
                    Hand off
                  </label>
                  <button
                    type="button"
                    onClick={() => removeNode(i)}
                    disabled={!canManage || draft.nodes.length <= 1}
                    className="rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-30"
                    aria-label={`Remove node ${n.id || i + 1}`}
                  >
                    <Trash className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="space-y-1">
                <Label
                  htmlFor={`cf-n-msg-${i}`}
                  className="text-[11px] text-muted-foreground"
                >
                  Bot message
                </Label>
                <Textarea
                  id={`cf-n-msg-${i}`}
                  value={n.message}
                  onChange={(e) => patchNode(i, { message: e.target.value })}
                  rows={2}
                  maxLength={1000}
                  placeholder="What would you like to do?"
                  disabled={!canManage}
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    Visitor options
                  </p>
                  {canManage && n.options.length < 8 && !n.terminal && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1 text-[11px]"
                      onClick={() =>
                        patchNode(i, { options: [...n.options, emptyOption()] })
                      }
                    >
                      <Plus className="h-3 w-3" /> Add option
                    </Button>
                  )}
                </div>
                {n.options.length === 0 && (
                  <p className="rounded-lg border border-dashed border-border px-3 py-2 text-[11px] text-muted-foreground">
                    No options. Terminal nodes show their message and close;
                    otherwise add an option that jumps to another node or hands
                    off.
                  </p>
                )}
                {n.options.map((o, oi) => (
                  <div
                    key={oi}
                    className="flex flex-wrap items-start gap-2 rounded-lg border border-border/70 bg-card p-2"
                  >
                    <div className="min-w-[9rem] flex-1 space-y-1">
                      <Label
                        htmlFor={`cf-o-label-${i}-${oi}`}
                        className="text-[10px] text-muted-foreground"
                      >
                        Label
                      </Label>
                      <Input
                        id={`cf-o-label-${i}-${oi}`}
                        value={o.label}
                        onChange={(e) =>
                          patchOption(i, oi, { label: e.target.value })
                        }
                        placeholder="e.g. Billing"
                        maxLength={120}
                        className="h-8 text-xs"
                        disabled={!canManage}
                      />
                    </div>
                    <div className="w-32 space-y-1">
                      <Label
                        htmlFor={`cf-o-next-${i}-${oi}`}
                        className="text-[10px] text-muted-foreground"
                      >
                        Next node
                      </Label>
                      <Select
                        id={`cf-o-next-${i}-${oi}`}
                        value={o.next}
                        onChange={(e) =>
                          patchOption(i, oi, { next: e.target.value })
                        }
                        className="h-8 text-xs"
                        disabled={!canManage}
                      >
                        <option value="">None (end here)</option>
                        {nodeIds
                          .filter((id) => id !== n.id)
                          .map((id) => (
                            <option key={id} value={id}>
                              {id}
                            </option>
                          ))}
                      </Select>
                    </div>
                    <div className="w-32 space-y-1">
                      <Label
                        htmlFor={`cf-o-action-${i}-${oi}`}
                        className="text-[10px] text-muted-foreground"
                      >
                        Action
                      </Label>
                      <Select
                        id={`cf-o-action-${i}-${oi}`}
                        value={o.action}
                        onChange={(e) =>
                          patchOption(i, oi, {
                            action: e.target.value as FlowOptionDraft["action"],
                          })
                        }
                        className="h-8 text-xs"
                        disabled={!canManage}
                      >
                        <option value="">Continue / next</option>
                        <option value="handoff">Hand off to agent</option>
                        <option value="end">End flow</option>
                        <option value="message">Show quick reply</option>
                      </Select>
                    </div>
                    {o.action === "message" && (
                      <div className="min-w-[10rem] flex-[2] space-y-1">
                        <Label
                          htmlFor={`cf-o-reply-${i}-${oi}`}
                          className="text-[10px] text-muted-foreground"
                        >
                          Quick reply text
                        </Label>
                        <Input
                          id={`cf-o-reply-${i}-${oi}`}
                          value={o.reply}
                          onChange={(e) =>
                            patchOption(i, oi, { reply: e.target.value })
                          }
                          maxLength={1000}
                          className="h-8 text-xs"
                          disabled={!canManage}
                        />
                      </div>
                    )}
                    {canManage && (
                      <button
                        type="button"
                        onClick={() =>
                          patchNode(i, {
                            options: n.options.filter((_, j) => j !== oi),
                          })
                        }
                        className="mt-5 rounded-md p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        aria-label="Remove option"
                      >
                        <Trash className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      {canManage ? (
        <div className="flex justify-end">
          <Button
            type="submit"
            variant="brand"
            disabled={busy === "save" || !draft.name.trim()}
          >
            {busy === "save" ? (
              <CircleNotch className="h-4 w-4 animate-spin" />
            ) : (
              <FloppyDisk className="h-4 w-4" />
            )}{" "}
            {flow ? "Save flow" : "Create flow"}
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          You have read-only access to chat flows. Ask an administrator for
          chat.manage to make changes.
        </p>
      )}
    </form>
  );
}
