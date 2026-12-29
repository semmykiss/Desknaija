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
import {
  Check,
  Copy,
  CircleNotch,
  TreeStructure,
  Plus,
  Power,
} from "@phosphor-icons/react/ssr";

export type ScimTokenRow = {
  id: string;
  name: string;
  description: string | null;
  prefix: string;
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

export function ScimManager({
  tokens,
  canManage,
  baseUrl,
}: {
  tokens: ScimTokenRow[];
  canManage: boolean;
  baseUrl: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reveal, setReveal] = useState<{ name: string; token: string } | null>(
    null,
  );
  const [copied, setCopied] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    name: "",
    description: "",
    expiresAt: "",
  });

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setNotice("");
    setBusy("create");
    try {
      const result: any = await api("/api/manage/scim-tokens", {
        method: "POST",
        body: {
          name: form.name,
          description: form.description || null,
          ...(form.expiresAt
            ? { expiresAt: new Date(form.expiresAt).toISOString() }
            : {}),
        },
      });
      if (result?.token) {
        setReveal({ name: result.row?.name ?? form.name, token: result.token });
        setCopied(false);
      }
      setForm({ name: "", description: "", expiresAt: "" });
      setShowForm(false);
      setNotice(
        "SCIM token created. Copy it now - it will not be shown again.",
      );
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not create the SCIM token");
    } finally {
      setBusy("");
    }
  }

  async function revoke(row: ScimTokenRow) {
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `Revoke SCIM token"${row.name}"? Identity providers using it will stop provisioning immediately.`,
      )
    ) {
      return;
    }
    setBusy(`revoke-${row.id}`);
    setError("");
    setNotice("");
    try {
      await api(`/api/manage/scim-tokens/${row.id}`, { method: "DELETE" });
      setNotice(`SCIM token"${row.name}" revoked.`);
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? "Could not revoke the SCIM token");
    } finally {
      setBusy("");
    }
  }

  async function copyToken() {
    if (!reveal) return;
    try {
      await navigator.clipboard.writeText(reveal.token);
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
            <TreeStructure className="h-4 w-4" /> SCIM 2.0 provisioning
          </CardTitle>
          <CardDescription>
            Connect an identity provider (Microsoft Entra ID, Okta, etc.) to
            provision workspace members and support groups automatically. Use
            the SCIM base URL{""}
            <code className="rounded bg-muted px-1">{baseUrl}</code> with{""}
            <code className="rounded bg-muted px-1">
              Authorization: Bearer &lt;token&gt;
            </code>
            . Tokens are shown once at creation and stored only as a hash;
            revoking is permanent. Provisioned users receive the Agent role at
            own scope by default and can be re-assigned in the dashboard.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!canManage && (
            <p className="rounded-md bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
              You can view SCIM tokens but need tenant-scoped{" "}
              <code className="rounded bg-muted px-1">scim.manage</code>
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
                SCIM token for &ldquo;{reveal.name}&rdquo; - shown once, store
                it securely.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 break-all rounded-md border bg-card px-3 py-2 font-mono text-xs">
                  {reveal.token}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={copyToken}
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

          {tokens.length === 0 ? (
            <p className="text-sm text-muted-foreground">No SCIM tokens yet.</p>
          ) : (
            <div className="divide-y rounded-lg border">
              {tokens.map((row) => (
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
                      <span className="tracking-widest">********</span>
                    </p>
                    {row.description && (
                      <p className="text-sm text-muted-foreground">
                        {row.description}
                      </p>
                    )}
                    <p
                      suppressHydrationWarning
                      className="text-xs text-muted-foreground"
                    >
                      Created {formatRelative(row.createdAt)} | Last used{""}
                      {row.lastUsedAt
                        ? formatRelative(row.lastUsedAt)
                        : "never"}
                      {row.expiresAt
                        ? ` | Expires ${utcStamp(row.expiresAt)}`
                        : ""}
                      {row.revokedAt
                        ? ` | Revoked ${utcStamp(row.revokedAt)}`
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
              <Plus className="h-4 w-4" /> Create SCIM token
            </Button>
          )}

          {canManage && showForm && (
            <form
              onSubmit={create}
              className="space-y-3 rounded-lg border bg-muted/40 p-4"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="scim-name">Name</Label>
                  <Input
                    id="scim-name"
                    required
                    minLength={2}
                    maxLength={150}
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="Entra ID provisioning"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="scim-expiry">
                    Expires at (optional, UTC)
                  </Label>
                  <Input
                    id="scim-expiry"
                    type="datetime-local"
                    value={form.expiresAt}
                    onChange={(e) =>
                      setForm({ ...form, expiresAt: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="scim-desc">Description (optional)</Label>
                <Textarea
                  id="scim-desc"
                  rows={2}
                  maxLength={500}
                  value={form.description}
                  onChange={(e) =>
                    setForm({ ...form, description: e.target.value })
                  }
                  placeholder="Which directory uses this token and who owns it"
                />
              </div>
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
                  Create token
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
