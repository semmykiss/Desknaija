"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Eye,
  EyeSlash,
  Key,
  CircleNotch,
  ShieldCheck,
} from "@phosphor-icons/react/ssr";
import { ThemeToggle } from "@/components/theme-toggle";

export function OwnerLoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/platform/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Unable to sign in");
        setLoading(false);
        return;
      }
      router.push("/owner");
      router.refresh();
    } catch {
      setError("Network error - try again");
      setLoading(false);
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <ThemeToggle
        tone="outline"
        className="fixed right-4 top-4 z-50 sm:right-6 sm:top-6"
      />
      <div className="grid w-full max-w-4xl overflow-hidden rounded-xl border border-border bg-card lg:grid-cols-2">
        {/* Info panel */}
        <div className="hidden flex-col justify-between bg-sidebar p-10 text-sidebar-foreground lg:flex">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-md bg-brass text-sidebar">
              <ShieldCheck className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[15px] font-bold tracking-tight text-white">
                DeskNaija
              </p>
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-sidebar-accent">
                Platform console
              </p>
            </div>
          </div>

          <div>
            <p className="flex items-center gap-3 text-[10.5px] font-medium uppercase tracking-[0.28em] text-sidebar-accent">
              <span className="h-px w-6 bg-brass/70" aria-hidden="true" />
              Operator console
            </p>
            <h1 className="mt-5 font-display text-[2.15rem] font-normal leading-[1.12] tracking-[-0.01em] text-white">
              The operator console for the DeskNaija platform.
            </h1>
            <p className="mt-3 max-w-sm text-sm leading-relaxed text-sidebar-foreground">
              Provision workspaces on their own subdomain, manage plans and
              licenses, and review operator activity.
            </p>
            <ul className="mt-6 space-y-2.5 text-sm text-sidebar-foreground">
              <li>Workspace provisioning with subdomains</li>
              <li>Plan entitlements, seats, trials and expiry</li>
              <li>Suspend or restore access across login, portal and widget</li>
              <li>Separate owner accounts, never mixed with workspace users</li>
            </ul>
          </div>

          <p className="text-[11px] text-sidebar-muted">
            Sessions expire after 12 hours. Every operator action is recorded in
            the audit log.
          </p>
        </div>

        {/* Form panel */}
        <div className="flex flex-col justify-center p-8 sm:p-12">
          <div className="mb-8 lg:hidden">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-md bg-sidebar text-brass">
                <ShieldCheck className="h-4 w-4" />
              </span>
              <div>
                <p className="text-sm font-semibold text-foreground">
                  DeskNaija
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Platform console
                </p>
              </div>
            </div>
          </div>

          <div>
            <p className="flex items-center gap-3 text-[10.5px] font-medium uppercase tracking-[0.28em] text-muted-foreground">
              <span className="h-px w-6 bg-brass/70" aria-hidden="true" />
              Platform console
            </p>
            <h2 className="mt-4 font-display text-[2rem] font-normal leading-[1.12] tracking-[-0.01em] text-foreground">
              Operator sign-in
            </h2>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            Use your platform owner account. Workspace logins do not work here.
          </p>

          <form onSubmit={handleSubmit} className="mt-8 space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="owner-email"
                className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground"
              >
                Owner email
              </label>
              <input
                id="owner-email"
                type="email"
                autoComplete="email"
                required
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="owner@desknaija.com"
                className="h-11 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground outline-none transition placeholder:text-muted-foreground/70 focus:border-ring focus:ring-2 focus:ring-ring/30"
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="owner-password"
                className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="owner-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="h-11 w-full rounded-md border border-input bg-card pl-3 pr-10 text-sm text-foreground outline-none transition focus:border-ring focus:ring-2 focus:ring-ring/30"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted-foreground transition hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {showPassword ? (
                    <EyeSlash className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-status-breached/25 bg-status-breached-soft px-3.5 py-2.5 text-sm text-status-breached"
              >
                <Key className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary text-sm font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? <CircleNotch className="h-4 w-4 animate-spin" /> : null}
              {loading ? "Signing in..." : "Sign in"}
            </button>
          </form>

          <div className="mt-8 flex items-center justify-between border-t border-divider pt-5 text-xs text-muted-foreground">
            <span>Not an operator?</span>
            <Link
              href="/login"
              className="font-medium text-primary transition-colors hover:text-primary-strong"
            >
              Workspace sign in
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
