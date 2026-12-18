"use client";

import { useState } from "react";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Headphones, Loader2, ShieldCheck, Zap, MessageSquare, ArrowRight } from "lucide-react";

const HIGHLIGHTS = [
  { icon: MessageSquare, title: "Unified inbox", desc: "Tickets, live chat and calls in one workspace." },
  { icon: Zap, title: "Automations & SLAs", desc: "Route, escalate and resolve faster, automatically." },
  { icon: ShieldCheck, title: "Enterprise-ready", desc: "Role-based access, audit logs and multi-tenant isolation." },
];

export function LoginForm({ mfaEnabled, entraEnabled }: { mfaEnabled: boolean; entraEnabled: boolean }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    const res = await signIn("credentials", { email, password, totpCode: totpCode || undefined, redirect: false });
    setLoading(false);
    if (res?.error) {
      setError(mfaEnabled ? "Invalid email, password or authentication code." : "Invalid email or password.");
      return;
    }
    router.push("/dashboard");
    router.refresh();
  }

  return (
    <main className="flex min-h-screen bg-card">
      {/* Brand panel */}
      <div className="gradient-brand relative hidden w-1/2 flex-col justify-between overflow-hidden p-12 text-white lg:flex">
        <div className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full bg-white/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 -left-16 h-96 w-96 rounded-full bg-black/10 blur-3xl" />

        <Link href="/" className="relative flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 backdrop-blur">
            <Headphones className="h-5 w-5" />
          </span>
          <span className="text-lg font-bold tracking-tight">DeskNaija</span>
        </Link>

        <div className="relative max-w-md">
          <h1 className="text-3xl font-bold leading-tight tracking-tight">
            Support your customers deserve — all in one place.
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-white/80">
            The omnichannel support suite built for Nigerian businesses. Resolve faster, automate more, and never miss a conversation.
          </p>

          <ul className="mt-8 space-y-4">
            {HIGHLIGHTS.map((h) => (
              <li key={h.title} className="flex items-start gap-3">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/15">
                  <h.icon className="h-4 w-4" />
                </span>
                <span>
                  <span className="block text-sm font-semibold">{h.title}</span>
                  <span className="block text-xs text-white/70">{h.desc}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-xs text-white/60">
          © {new Date().getFullYear()} DeskNaija · Support Suite
        </p>
      </div>

      {/* Form panel */}
      <div className="flex w-full items-center justify-center bg-[hsl(var(--bg))] px-4 py-12 lg:w-1/2">
        <div className="w-full max-w-sm">
          <Link href="/" className="mb-8 flex items-center gap-2.5 lg:hidden">
            <span className="gradient-brand flex h-9 w-9 items-center justify-center rounded-xl text-white">
              <Headphones className="h-5 w-5" />
            </span>
            <span className="text-xl font-bold tracking-tight">DeskNaija</span>
          </Link>

          <div className="mb-8">
            <h2 className="text-2xl font-bold tracking-tight">Welcome back</h2>
            <p className="mt-1.5 text-sm text-muted-foreground">Sign in to your support workspace.</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="email">Work email</Label>
              <Input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                required
                autoFocus
                className="h-10"
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Password</Label>
                <Link href="/forgot-password" className="text-xs font-medium text-primary hover:underline">
                  Forgot password?
                </Link>
              </div>
              <Input
                id="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
                className="h-10"
              />
            </div>
            {mfaEnabled && (
              <div className="space-y-1.5">
                <Label htmlFor="totp">Authentication code</Label>
                <Input
                  id="totp"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="6-digit code from your authenticator"
                  className="h-10"
                />
                <p className="text-xs text-muted-foreground">Only required if you have enabled two-factor authentication.</p>
              </div>
            )}
            {error && (
              <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">{error}</p>
            )}
            <Button type="submit" className="gradient-brand h-10 w-full shadow-md" disabled={loading}>
              {loading && <Loader2 className="h-4 w-4 animate-spin" />} Sign in
              {!loading && <ArrowRight className="h-4 w-4" />}
            </Button>
          </form>

          {entraEnabled && (
            <>
              <div className="my-4 flex items-center gap-3">
                <span className="h-px flex-1 bg-border" />
                <span className="text-xs text-muted-foreground">or</span>
                <span className="h-px flex-1 bg-border" />
              </div>
              <Button
                type="button"
                variant="outline"
                className="h-10 w-full"
                onClick={() => signIn("entra-id", { callbackUrl: "/dashboard" })}
              >
                <ShieldCheck className="h-4 w-4" /> Continue with Microsoft Entra ID
              </Button>
            </>
          )}

          <p className="mt-6 text-center text-sm text-muted-foreground">
            New to DeskNaija?{" "}
            <Link href="/signup" className="font-medium text-primary hover:underline">
              Create an account
            </Link>
          </p>

          <div className="mt-6 rounded-xl border border-border bg-card p-3.5 text-xs text-muted-foreground shadow-sm">
            <strong className="font-semibold text-foreground">Demo tip:</strong> use the seeded account —{" "}
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">admin@desknaija.demo</code>{" "}
            /{" "}
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">password123</code>
          </div>
        </div>
      </div>
    </main>
  );
}