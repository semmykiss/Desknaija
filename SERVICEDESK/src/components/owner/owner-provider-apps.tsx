"use client";

import { useEffect, useState } from "react";
import {
  Warning,
  Check,
  Copy,
  ArrowSquareOut,
  Key,
  CircleNotch,
  Trash,
} from "@phosphor-icons/react/ssr";
import type { ProviderAppView } from "@/lib/services/provider-apps";
import { cn } from "@/lib/utils";
import { OwnerCard, OwnerPageHeader } from "@/components/owner/owner-ui";

const SOURCE_LABEL: Record<ProviderAppView["source"], string> = {
  database: "Saved here",
  environment: "Server environment",
  none: "Not configured",
};

const INPUT_CLASS =
  "h-11 w-full rounded-xl border border-border bg-muted/60 px-3.5 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none transition focus:border-ring focus:ring-2 focus:ring-ring/30";

export function OwnerProviderApps({
  initialApps,
}: {
  initialApps: ProviderAppView[];
}) {
  const [apps, setApps] = useState(initialApps);
  const [success, setSuccess] = useState("");

  // Refresh from the backend API so env-only configuration is read from the
  // process that actually handles OAuth (not the frontend SSR process).
  useEffect(() => {
    let active = true;
    fetch("/api/platform/provider-apps", { credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && Array.isArray(data?.apps)) setApps(data.apps);
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!success) return;
    const timer = setTimeout(() => setSuccess(""), 5000);
    return () => clearTimeout(timer);
  }, [success]);

  function applyApp(next: ProviderAppView) {
    setApps((list) =>
      list.map((app) => (app.provider === next.provider ? next : app)),
    );
  }

  return (
    <div>
      <OwnerPageHeader
        eyebrow="Connections"
        title="Provider apps"
        description="Register each provider app once for the whole deployment. Workspace admins then only click Connect and sign in on the provider's own page with their username, password and 2FA — no app IDs or secrets are shown to them."
      />

      {success && (
        <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-status-resolved/25 bg-status-resolved-soft px-4 py-3 text-sm text-status-resolved">
          <Check className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      <div className="space-y-5">
        {apps.map((app) => (
          <ProviderAppCard
            key={app.provider}
            app={app}
            onUpdate={applyApp}
            onSuccess={setSuccess}
          />
        ))}
      </div>

      <p className="mt-5 text-xs leading-relaxed text-muted-foreground">
        Saved credentials are encrypted at rest with{" "}
        <span className="font-mono">APP_ENCRYPTION_KEY</span> and are never
        returned by the API. Environment variables remain a fallback; a saved
        app always takes priority over server environment values.
      </p>
    </div>
  );
}

function ProviderAppCard({
  app,
  onUpdate,
  onSuccess,
}: {
  app: ProviderAppView;
  onUpdate: (next: ProviderAppView) => void;
  onSuccess: (message: string) => void;
}) {
  const isMeta = app.provider === "meta";
  const isEmail = app.kind === "email";
  const [clientId, setClientId] = useState(app.clientId ?? "");
  const [clientSecret, setClientSecret] = useState("");
  const [verifyToken, setVerifyToken] = useState("");
  const [loginConfigId, setLoginConfigId] = useState(
    app.loginConfigId ?? "",
  );
  const [busy, setBusy] = useState<"save" | "remove" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState("");

  useEffect(() => {
    setClientId(app.clientId ?? "");
    setClientSecret("");
    setVerifyToken("");
    setLoginConfigId(app.loginConfigId ?? "");
    setError("");
  }, [
    app.clientId,
    app.loginConfigId,
    app.provider,
    app.updatedAt,
  ]);

  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
      window.setTimeout(() => setCopied(""), 2000);
    } catch {
      setError("Could not copy automatically. Select the value and copy it.");
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy("save");
    setError("");
    setNotice("");
    try {
      const res = await fetch(`/api/platform/provider-apps/${app.provider}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          clientId,
          clientSecret,
          verifyToken: isMeta ? verifyToken : undefined,
          loginConfigId: isMeta ? loginConfigId : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Could not save the provider app");
        return;
      }
      onUpdate(data.app);
      setClientSecret("");
      setVerifyToken("");
      setNotice("Saved. Workspace admins can now use Connect.");
      onSuccess(`${app.label} is now configured.`);
    } catch {
      setError("Network error - try again");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (
      !window.confirm(
        `Remove the saved ${app.label} app? Workspaces will not be able to connect through it unless server environment values are set.`,
      )
    ) {
      return;
    }
    setBusy("remove");
    setError("");
    setNotice("");
    try {
      const res = await fetch(`/api/platform/provider-apps/${app.provider}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Could not remove the provider app");
        return;
      }
      onUpdate(data.app);
      setNotice(
        "Saved app removed. Server environment values, if present, still apply.",
      );
      onSuccess(`${app.label} saved app removed.`);
    } catch {
      setError("Network error - try again");
    } finally {
      setBusy(null);
    }
  }

  const hasSavedSecret = app.source === "database" && app.hasClientSecret;
  const hasSavedVerifyToken =
    app.source === "database" && app.hasVerifyToken;

  return (
    <OwnerCard className="p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span
            className={cn(
              "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border",
              app.configured
                ? "border-status-resolved/25 bg-status-resolved-soft text-status-resolved"
                : "border-border bg-muted/60 text-muted-foreground",
            )}
          >
            <Key className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-[1.3rem] font-normal tracking-[-0.01em] text-foreground">
              {app.label}
            </h2>
            <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted-foreground">
              {isMeta
                ? "One Meta app enables Facebook Page and Instagram Business sign-in for every workspace."
                : isEmail
                  ? `One ${app.label} OAuth app enables one-click support mailbox sign-in and automatic inbox sync for every workspace.`
                  : "One X OAuth 2.0 app enables X sign-in for every workspace."}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded border px-2.5 py-0.5 text-[11px] font-semibold",
              app.configured
                ? "border-status-resolved/25 bg-status-resolved-soft text-status-resolved"
                : "border-border bg-muted/60 text-muted-foreground",
            )}
          >
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                app.configured ? "bg-status-resolved" : "bg-muted-foreground",
              )}
            />
            {app.configured ? "Connect enabled" : "Connect disabled"}
          </span>
          <span className="inline-flex items-center rounded border border-border bg-muted/60 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
            {SOURCE_LABEL[app.source]}
          </span>
        </div>
      </div>

      {app.updatedAt && (
        <p className="mt-3 text-[11px] text-muted-foreground">
          Last saved{" "}
          {new Date(app.updatedAt).toLocaleString("en-GB", {
            day: "2-digit",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          })}
          {app.updatedBy ? ` by ${app.updatedBy}` : ""}.
        </p>
      )}

      {app.needsSecretUpdate && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2.5 rounded-xl border border-status-pending/25 bg-status-pending-soft px-3.5 py-3 text-xs text-status-pending"
        >
          <Warning className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            The saved client secret cannot be decrypted with the current{" "}
            <span className="font-mono">APP_ENCRYPTION_KEY</span>. Enter the
            secret again to re-enable Connect.
          </span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-status-breached/25 bg-status-breached-soft px-3.5 py-3 text-sm text-status-breached"
        >
          {error}
        </div>
      )}
      {notice && (
        <div className="mt-4 rounded-xl border border-status-resolved/25 bg-status-resolved-soft px-3.5 py-3 text-sm text-status-resolved">
          {notice}
        </div>
      )}

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(280px,0.85fr)]">
        <form onSubmit={save} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor={`${app.provider}-client-id`}
              className="text-xs font-medium text-foreground"
            >
              {isMeta
                ? "Meta App ID"
                : isEmail
                  ? `${app.label} Client ID`
                  : "OAuth 2.0 Client ID"}
            </label>
            <input
              id={`${app.provider}-client-id`}
              required
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder={
                isMeta
                  ? "123456789012345"
                  : isEmail
                    ? "OAuth client ID from the provider console"
                    : "Your X OAuth 2.0 client ID"
              }
              inputMode={isMeta ? "numeric" : undefined}
              autoComplete="off"
              spellCheck={false}
              className={INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor={`${app.provider}-client-secret`}
              className="text-xs font-medium text-foreground"
            >
              {isMeta
                ? "Meta App Secret"
                : isEmail
                  ? `${app.label} Client Secret`
                  : "OAuth 2.0 Client Secret"}
            </label>
            <input
              id={`${app.provider}-client-secret`}
              type="password"
              required={!hasSavedSecret}
              value={clientSecret}
              onChange={(e) => setClientSecret(e.target.value)}
              placeholder={
                hasSavedSecret
                  ? "Leave blank to keep the saved secret"
                  : "Enter the client secret"
              }
              autoComplete="new-password"
              spellCheck={false}
              className={INPUT_CLASS}
            />
            <p className="text-[11px] text-muted-foreground">
              {hasSavedSecret
                ? "Leave blank to keep the saved secret. Entering a new value replaces it."
                : "Encrypted at rest and never shown again."}
            </p>
          </div>

          {isMeta && (
            <div className="space-y-1.5">
              <label
                htmlFor="meta-verify-token"
                className="text-xs font-medium text-foreground"
              >
                Webhook verify token{" "}
                <span className="font-normal text-muted-foreground">
                  (optional)
                </span>
              </label>
              <input
                id="meta-verify-token"
                value={verifyToken}
                onChange={(e) => setVerifyToken(e.target.value)}
                placeholder={
                  hasSavedVerifyToken
                    ? "Leave blank to keep the saved token"
                    : "Any random string you also paste into Meta"
                }
                autoComplete="off"
                spellCheck={false}
                className={INPUT_CLASS}
              />
              <p className="text-[11px] text-muted-foreground">
                Used to answer Meta&apos;s webhook verification challenge. Leave
                blank to keep the current token; saving without one disables
                verification only if no environment token exists.
              </p>
            </div>
          )}

          {isMeta && (
            <div className="space-y-1.5">
              <label
                htmlFor="meta-login-config-id"
                className="text-xs font-medium text-foreground"
              >
                Facebook Login configuration ID{" "}
                <span className="font-normal text-muted-foreground">
                  (optional)
                </span>
              </label>
              <input
                id="meta-login-config-id"
                value={loginConfigId}
                onChange={(e) => setLoginConfigId(e.target.value)}
                placeholder="e.g. 1234567890123456"
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                className={INPUT_CLASS}
              />
              <p className="text-[11px] text-muted-foreground">
                Recommended for business-type apps. When set, Connect sends this
                configuration to Meta instead of a raw permission list, so the
                permissions and assets are controlled under{" "}
                <span className="font-medium text-foreground">
                  Facebook Login for Business → Configurations
                </span>
                . Clear the field to fall back to the built-in permission list.
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5 border-t border-border pt-4">
            <button
              type="submit"
              disabled={busy !== null}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-strong disabled:opacity-60"
            >
              {busy === "save" ? (
                <CircleNotch className="h-4 w-4 animate-spin" />
              ) : (
                <Key className="h-4 w-4" />
              )}
              {busy === "save" ? "Saving." : "Save provider app"}
            </button>
            {app.source === "database" && (
              <button
                type="button"
                onClick={remove}
                disabled={busy !== null}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-border bg-muted/60 px-4 text-sm font-medium text-muted-foreground transition hover:border-status-breached/30 hover:bg-status-breached-soft hover:text-status-breached disabled:opacity-50"
              >
                {busy === "remove" ? (
                  <CircleNotch className="h-4 w-4 animate-spin" />
                ) : (
                  <Trash className="h-4 w-4" />
                )}
                Remove saved app
              </button>
            )}
          </div>
        </form>

        <div className="rounded-xl border border-border bg-muted/30 p-4">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            Provider setup
          </p>
          <ol className="mt-2.5 list-decimal space-y-1.5 pl-4 text-xs leading-relaxed text-muted-foreground">
            {isEmail ? (
              <>
                <li>
                  Create or open an OAuth app in the provider console for{" "}
                  {app.label}.
                </li>
                <li>
                  Add the OAuth callback URL below as an authorized redirect
                  URI. Workspace admins sign in through DeskNaija&apos;s shared
                  callback.
                </li>
                <li>
                  Enable the scopes listed below.{" "}
                  {app.provider === "microsoft"
                    ? "Allow delegated Mail.ReadWrite, Mail.Send, User.Read and offline_access."
                    : app.provider === "zoho"
                      ? "Use a Zoho OAuth client with the Zoho Mail scopes below (Zoho Mail accounts are region-specific, for example .com, .eu, .in or .com.au)."
                      : "Enable the Gmail API for the project and add the Google scopes below on the OAuth consent screen."}
                </li>
                <li>
                  Copy the client ID and client secret into the form. Google
                  Workspace mailboxes use this same Google app.
                </li>
              </>
            ) : isMeta ? (
              <>
                <li>
                  Create or open a business-type app in the Meta for Developers
                  console and add the Facebook Login for Business product.
                </li>
                <li>
                  Under Facebook Login for Business → Configurations, create a
                  User access token configuration with Pages (show list, read
                  engagement, manage metadata, messaging) and Instagram (basic,
                  manage messages, manage comments) permissions, then paste its
                  Configuration ID above.
                </li>
                <li>
                  Under Facebook Login → Settings, add the OAuth callback URL
                  below. If you leave the configuration ID blank, also add the
                  same permissions under App Review → Permissions and features.
                </li>
                <li>
                  Copy the App ID and App Secret from App settings → Basic into
                  the form, then switch the app to Live when connecting real
                  accounts.
                </li>
                <li>
                  Set the webhook callback URL and verify token below. DeskNaija
                  subscribes each connected Page or account to the required
                  fields automatically.
                </li>
              </>
            ) : (
              <>
                <li>Create or open a project and app at developer.x.com.</li>
                <li>
                  Under User authentication settings, enable OAuth 2.0 and add
                  the callback URL below.
                </li>
                <li>
                  Request <span className="font-mono">tweet.read</span>,{" "}
                  <span className="font-mono">users.read</span>,{" "}
                  <span className="font-mono">dm.read</span> and{" "}
                  <span className="font-mono">offline.access</span>.
                </li>
                <li>
                  Copy the OAuth 2.0 Client ID and Client Secret into the form.
                </li>
              </>
            )}
          </ol>

          {app.scopes.length > 0 && (
            <div className="mt-3 space-y-1">
              <p className="text-[11px] font-medium text-foreground">
                OAuth scopes
              </p>
              <div className="flex flex-wrap gap-1">
                {app.scopes.map((scope) => (
                  <code
                    key={scope}
                    className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                  >
                    {scope}
                  </code>
                ))}
              </div>
            </div>
          )}

          <div className="mt-4 space-y-3">
            <UrlRow
              label="OAuth callback URL"
              value={app.redirectUri}
              copied={copied === "callback"}
              onCopy={() => copy("callback", app.redirectUri)}
            />
            {app.webhookUrl && (
              <UrlRow
                label={isMeta ? "Webhook URL" : "Account Activity webhook URL"}
                value={app.webhookUrl}
                copied={copied === "webhook"}
                onCopy={() => copy("webhook", app.webhookUrl)}
              />
            )}
          </div>

          <a
            href={
              app.docsUrl ||
              (isMeta
                ? "https://developers.facebook.com/apps/"
                : "https://developer.x.com/en/portal/dashboard")
            }
            target="_blank"
            rel="noreferrer"
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
          >
            Open{" "}
            {app.kind === "email"
              ? app.label
              : app.provider === "meta"
                ? "Meta"
                : "X"}{" "}
            developer console
            <ArrowSquareOut className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>
    </OwnerCard>
  );
}

function UrlRow({
  label,
  value,
  copied,
  onCopy,
}: {
  label: string;
  value: string;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="space-y-1">
      <p className="text-[11px] font-medium text-foreground">{label}</p>
      <div className="flex items-start gap-1.5">
        <code className="min-w-0 flex-1 break-all rounded-lg border border-border bg-card px-2.5 py-2 font-mono text-[11px] leading-relaxed text-foreground">
          {value}
        </code>
        <button
          type="button"
          onClick={onCopy}
          aria-label={`Copy ${label}`}
          title={`Copy ${label}`}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition hover:bg-accent hover:text-foreground"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-status-resolved" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
        </button>
      </div>
    </div>
  );
}
