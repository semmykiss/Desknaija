"use client";

import { useState } from "react";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Loader2,
  ShieldCheck,
  ArrowRight,
  AlertCircle,
  LogIn,
} from "lucide-react";
import { AuthLayout } from "@/components/auth-layout";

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

  return (
    <AuthLayout>
      <div className="mb-7 flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
          <LogIn className="h-5 w-5" />
        </span>
        <div>
          <h2 className="text-[26px] font-bold tracking-tight">Welcome back</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Sign in to your support workspace.
          </p>
        </div>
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
            autoComplete="email"
            className="h-11"
          />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <Link
              href="/forgot-password"
              className="text-xs font-medium text-primary hover:underline"
            >
              Forgot password?
            </Link>
          </div>
          <Input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter your password"
            required
            autoComplete="current-password"
            className="h-11"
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
              onChange={(e) =>
                setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))
              }
              placeholder="6-digit code from your authenticator"
              className="h-11"
            />
            <p className="text-xs text-muted-foreground">
              Only required if you have enabled two-factor authentication.
            </p>
          </div>
        )}
        {error && (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-destructive/20 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
          </p>
        )}
        <Button
          type="submit"
          variant="brand"
          className="h-11 w-full"
          disabled={loading}
        >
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
            className="h-11 w-full"
            onClick={() => signIn("entra-id", { callbackUrl: "/dashboard" })}
          >
            <ShieldCheck className="h-4 w-4" /> Continue with Microsoft Entra ID
          </Button>
        </>
      )}

      <p className="mt-6 text-center text-sm text-muted-foreground">
        New to DeskNaija?{""}
        <Link
          href="/signup"
          className="font-medium text-primary hover:underline"
        >
          Create an account
        </Link>
      </p>

      <div className="mt-6 rounded-lg border border-border/70 bg-muted/40 p-3.5 text-xs leading-relaxed text-muted-foreground">
        <p className="font-medium text-foreground">Demo account</p>
        <p className="mt-1">
          <code className="rounded bg-card px-1.5 py-0.5 font-mono text-[11px] text-foreground">
            admin@desknaija.demo
          </code>
          {" /"}
          <code className="rounded bg-card px-1.5 py-0.5 font-mono text-[11px] text-foreground">
            password123
          </code>
        </p>
      </div>
    </AuthLayout>
  );
}
