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
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { api } from "@/lib/api-client";
import { cn, formatRelative } from "@/lib/utils";
import { API_SCOPES, API_SCOPE_LIST, type ApiScope } from "@/lib/api/scopes";
import {
  Check,
  Copy,
  Key as KeyRound,
  CircleNotch,
  Plus,
  Power,
} from "@phosphor-icons/react/ssr";

export type ApiKeyRow = {
  id: string;
  name: string;
  description: string | null;
  prefix: string;
  scopes: string[];
  rateLimitPerMinute: number;
  status: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

const STATUS_STYLE: Record<string, string> = {
  active: "bg-success/15 text-success",
  revoked: "bg-destructive/10 text-destructive",
};

function utcStamp(iso: string): string {
  return `${iso.slice(0, 16).replace("T", "")} UTC`;
}

function scopeLabel(scope: string): string {
  return API_SCOPES[scope as ApiScope]?.label ?? scope;
}

export function ApiKeysManager({
  apiKeys,
  canManage,
}: {
  apiKeys: ApiKeyRow[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reveal, setReveal] = useState<{ name: string; key: string } | null>(
    null,
  );
  const [copied, setCopied] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    name: "",
    description: "",
    scopes: ["ticket.view"] as ApiScope[],
    rateLimitPerMinute: "60",
    expiresAt: "",
  });

  function toggleScope(scope: ApiScope) {
    setForm((prev) => ({
      ...prev,
      scopes: prev.scopes.includes(scope)
        ? prev.scopes.filter((s) => s !== scope)
        : [...prev.scopes, scope],
    }));
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    if (form.scopes.length === 0) {
      setError("Choose at least one scope for the key.");
      return;
    }
    setBusy("create");
    try {
      const result: any = await api("/api/manage/api-keys", {
        method: "POST",
        body: {
          name: form.name,
          description: form.description || null,
          scopes: form.scopes,
          rateLimitPerMinute: Number(form.rateLimitPerMinute),
          ...(form.expiresAt
            ? { expiresAt: new Date(form.expiresAt).toISOString() }
            : {}),
        },
      });
      if (result?.key) {
        setReveal({ name: result.row?.name ?? form.name, key: result.key });
        setCopied(false);
      }
      setForm({
        name: "",
        description: "",
        scopes: ["ticket.view"],
        rateLimitPerMinute: "60",
        expiresAt: "",
      });
      setShowForm(false);
      setNotice(
        "API key created. Copy the key now - it will not be shown again.",
      );
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not create the API key");
    } finally {
      setBusy("");
    }
  }

  async function revoke(row: ApiKeyRow) {
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `Revoke API key"${row.name}"? Applications using it will stop working immediately.`,
      )
    ) {
      return;
    }
    setBusy(`revoke-${row.id}`);
    setError("");
    setNotice("");
    try {
      await api(`/api/manage/api-keys/${row.id}`, { method: "DELETE" });
      setNotice(`API key"${row.name}" revoked.`);
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not revoke the API key");
    } finally {
      setBusy("");
    }
  }

  async function copyKey() {
    if (!reveal) return;
    try {
      await navigator.clipboard.writeText(reveal.key);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="h-4 w-4" /> Public REST API keys
          </CardTitle>
          <CardDescription>
            Keys authenticate requests to{" "}
            <code className="rounded bg-muted px-1">/api/v1</code> with{""}
            <code className="rounded bg-muted px-1">
              Authorization: Bearer &lt;key&gt;
            </code>
            . Each key's effective rights are its scopes intersected with its
            creator's current role assignments, so revoking a role or
            deactivating the creator takes effect immediately. Send{""}
            <code className="rounded bg-muted px-1">Idempotency-Key</code> on
            POST/PATCH calls to make retries safe. Keys are shown once at
            creation and stored only as a hash; revoking is permanent.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!canManage && (
            <p className="rounded-md bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
              You can view API keys but need tenant-scoped{" "}
              <code className="rounded bg-muted px-1">apikey.manage</code>
              {""}
              to create or revoke them.
            </p>
          )}
          {error && (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}
          {notice && (
            <p className="rounded-md bg-success/10 px-3 py-2 text-sm text-success">
              {notice}
            </p>
          )}
          {reveal && (
            <div className="space-y-2 rounded-lg border border-primary/20 bg-primary/10 p-4">
              <p className="text-sm font-medium text-primary">
                API key for &ldquo;{reveal.name}&rdquo; - shown once, store it
                securely.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 break-all rounded-md border bg-card px-3 py-2 font-mono text-xs">
                  {reveal.key}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={copyKey}
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}{" "}
                  {copied ? "Copied" : "Copy"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setReveal(null)}
                >
                  Dismiss
                </Button>
              </div>
            </div>
          )}

          {apiKeys.length === 0 ? (
            <p className="text-sm text-muted-foreground">No API keys yet.</p>
          ) : (
            <div className="divide-y rounded-lg border">
              {apiKeys.map((row) => (
                <div
                  key={row.id}
                  className="flex flex-wrap items-start justify-between gap-3 p-4"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{row.name}</span>
                      <Badge
                        className={cn(
                          "border-0",
                          STATUS_STYLE[row.status] ?? "bg-muted",
                        )}
                      >
                        {row.status}
                      </Badge>
                    </div>
                    <p className="font-mono text-xs text-muted-foreground">
                      {row.prefix}_
                      <span className="tracking-widest">••••••••</span>
                    </p>
                    {row.description && (
                      <p className="text-sm text-muted-foreground">
                        {row.description}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-1.5">
                      {row.scopes.map((scope) => (
                        <span
                          key={scope}
                          className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground"
                        >
                          {scopeLabel(scope)}
                        </span>
                      ))}
                    </div>
                    <p
                      suppressHydrationWarning
                      className="text-xs text-muted-foreground"
                    >
                      {row.rateLimitPerMinute} req/min · Created{" "}
                      {formatRelative(row.createdAt)} · Last used{""}
                      {row.lastUsedAt
                        ? formatRelative(row.lastUsedAt)
                        : "never"}
                      {row.expiresAt
                        ? ` · Expires ${utcStamp(row.expiresAt)}`
                        : ""}
                      {row.revokedAt
                        ? ` · Revoked ${utcStamp(row.revokedAt)}`
                        : ""}
                    </p>
                  </div>
                  {canManage && row.status === "active" && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy === `revoke-${row.id}`}
                      onClick={() => revoke(row)}
                    >
                      {busy === `revoke-${row.id}` ? (
                        <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Power className="h-3.5 w-3.5" />
                      )}
                      {""}
                      Revoke
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}

          {canManage && !showForm && (
            <Button variant="outline" onClick={() => setShowForm(true)}>
              <Plus className="h-4 w-4" /> Create API key
            </Button>
          )}

          {canManage && showForm && (
            <form
              onSubmit={create}
              className="space-y-3 rounded-lg border bg-muted/40 p-4"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="ak-name">Name</Label>
                  <Input
                    id="ak-name"
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="CRM nightly sync"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ak-rate">
                    Rate limit (requests / minute)
                  </Label>
                  <Input
                    id="ak-rate"
                    type="number"
                    min={1}
                    max={6000}
                    required
                    value={form.rateLimitPerMinute}
                    onChange={(e) =>
                      setForm({ ...form, rateLimitPerMinute: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ak-desc">Description (optional)</Label>
                <Textarea
                  id="ak-desc"
                  rows={2}
                  value={form.description}
                  onChange={(e) =>
                    setForm({ ...form, description: e.target.value })
                  }
                  placeholder="Which system uses this key and who owns it"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ak-expiry">Expires at (optional, UTC)</Label>
                <Input
                  id="ak-expiry"
                  type="datetime-local"
                  value={form.expiresAt}
                  onChange={(e) =>
                    setForm({ ...form, expiresAt: e.target.value })
                  }
                  className="sm:w-64"
                />
              </div>
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Scopes</legend>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {API_SCOPE_LIST.map((scope) => (
                    <label
                      key={scope.code}
                      className="flex items-start gap-2 rounded-md border bg-card px-3 py-1.5 text-sm"
                    >
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={form.scopes.includes(scope.code)}
                        onChange={() => toggleScope(scope.code)}
                      />
                      <span>
                        <span className="block">{scope.label}</span>
                        <span className="block text-xs text-muted-foreground">
                          {scope.description}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  Reading or acting on a ticket always needs{" "}
                  <code className="rounded bg-muted px-1">ticket.view</code>
                  {""}
                  as well as the action scope. Assignment changes need{" "}
                  <code className="rounded bg-muted px-1">ticket.assign</code>;
                  resolve/close needs{" "}
                  <code className="rounded bg-muted px-1">ticket.close</code>.
                </p>
              </fieldset>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setShowForm(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="brand"
                  disabled={busy === "create"}
                >
                  {busy === "create" ? (
                    <CircleNotch className="h-4 w-4 animate-spin" />
                  ) : (
                    <Plus className="h-4 w-4" />
                  )}{" "}
                  Create key
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
