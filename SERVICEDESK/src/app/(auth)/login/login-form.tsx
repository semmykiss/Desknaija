"use client";

import { useState } from "react";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  CircleNotch,
  ArrowRight,
  WarningCircle,
  Eye,
  EyeSlash,
} from "@phosphor-icons/react/ssr";
import { AuthLayout } from "@/components/auth-layout";

function MicrosoftLogo() {
  return (
    <svg viewBox="0 0 21 21" className="h-[15px] w-[15px] shrink-0" aria-hidden="true">
      <rect x="1" y="1" width="9" height="9" fill="#F25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7FBA00" />
      <rect x="1" y="11" width="9" height="9" fill="#00A4EF" />
      <rect x="11" y="11" width="9" height="9" fill="#FFB900" />
    </svg>
  );
}

export function LoginForm({
  mfaEnabled,
  entraEnabled,
}: {
  mfaEnabled: boolean;
  entraEnabled: boolean;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    const res = await signIn("credentials", {
      email,
      password,
      totpCode: totpCode || undefined,
      redirect: false,
    });
    setLoading(false);
    if (res?.error) {
      setError(
        mfaEnabled
          ? "Invalid email, password or authentication code."
          : "Invalid email or password.",
      );
      return;
    }
    router.push("/dashboard");
    router.refresh();
  }

  function fillDemo() {
    setEmail("admin@desknaija.demo");
    setPassword("password123");
    setError("");
  }

  return (
    <AuthLayout>
      <div>
        <p className="flex items-center gap-3 text-[10.5px] font-medium uppercase tracking-[0.28em] text-muted-foreground">
          <span className="h-px w-6 bg-primary/50" aria-hidden="true" />
          Sign in
        </p>
        <h2 className="font-display mt-5 text-[2.4rem] font-normal leading-[1.1] tracking-[-0.01em]">
          Welcome back.
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          Enter your details to continue to your workspace.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="mt-8 space-y-5">
        <div className="space-y-2">
          <Label
            htmlFor="email"
            className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground"
          >
            Work email
          </Label>
          <Input
            id="email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            required
            autoFocus
            autoComplete="email"
            className="h-12 rounded-lg border-border/80 bg-card px-4 text-[15px] shadow-none focus-visible:border-primary/60 focus-visible:ring-1 focus-visible:ring-primary/25"
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <Label
              htmlFor="password"
              className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground"
            >
              Password
            </Label>
            <Link
              href="/forgot-password"
              className="text-xs font-medium text-primary/90 underline-offset-4 transition-colors hover:text-primary hover:underline"
            >
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <Input
              id="password"
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              required
              autoComplete="current-password"
              className="h-12 rounded-lg border-border/80 bg-card px-4 pr-11 text-[15px] shadow-none focus-visible:border-primary/60 focus-visible:ring-1 focus-visible:ring-primary/25"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              title={showPassword ? "Hide password" : "Show password"}
              className="absolute right-2 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {showPassword ? (
                <EyeSlash className="h-4 w-4" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        {mfaEnabled && (
          <div className="space-y-2">
            <Label
              htmlFor="totp"
              className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground"
            >
              Authentication code
            </Label>
            <Input
              id="totp"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={totpCode}
              onChange={(e) =>
                setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))
              }
              placeholder="6-digit code"
              className="h-12 rounded-lg border-border/80 bg-card px-4 font-mono text-[15px] tracking-[0.3em] shadow-none placeholder:font-sans placeholder:tracking-normal focus-visible:border-primary/60 focus-visible:ring-1 focus-visible:ring-primary/25"
            />
            <p className="text-xs text-muted-foreground">
              Only required if you have enabled two-factor authentication.
            </p>
          </div>
        )}

        {error && (
          <p
            role="alert"
            className="animate-fade-in flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive/[0.06] px-3.5 py-2.5 text-[13px] leading-relaxed text-destructive"
          >
            <WarningCircle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
          </p>
        )}

        <Button
          type="submit"
          variant="brand"
          className="group h-12 w-full rounded-lg text-[15px] font-medium tracking-tight shadow-sm transition-all active:scale-[0.995]"
          disabled={loading}
        >
          {loading ? (
            <>
              <CircleNotch className="h-4 w-4 animate-spin" /> Signing in…
            </>
          ) : (
            <>
              Sign in
              <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" />
            </>
          )}
        </Button>
      </form>

      {entraEnabled && (
        <>
          <div className="my-6 flex items-center gap-4">
            <span className="h-px flex-1 bg-border/70" />
            <span className="text-[10px] font-medium uppercase tracking-[0.2em] text-muted-foreground">
              or
            </span>
            <span className="h-px flex-1 bg-border/70" />
          </div>
          <Button
            type="button"
            variant="outline"
            className="h-12 w-full rounded-lg border-border/80 text-[14px] font-medium"
            onClick={() => signIn("entra-id", { callbackUrl: "/dashboard" })}
          >
            <MicrosoftLogo /> Continue with Microsoft Entra ID
          </Button>
        </>
      )}

      <p className="mt-8 text-center text-[13px] text-muted-foreground">
        New to DeskNaija?{" "}
        <Link
          href="/signup"
          className="font-medium text-primary underline-offset-4 transition-colors hover:underline"
        >
          Create an account
        </Link>
      </p>

      <div className="mt-8 flex items-center justify-between gap-4 rounded-lg border border-dashed border-border/80 px-4 py-3">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
            Demo workspace
          </p>
          <p className="mt-1 truncate font-mono text-[11px] text-muted-foreground">
            admin@desknaija.demo &middot; password123
          </p>
        </div>
        <button
          type="button"
          onClick={fillDemo}
          className="shrink-0 text-xs font-medium text-primary underline-offset-4 transition-colors hover:text-primary-strong hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Use demo
        </button>
      </div>
    </AuthLayout>
  );
}
