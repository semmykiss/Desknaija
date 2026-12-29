"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthLayout } from "@/components/auth-layout";
import {
  CircleNotch,
  ArrowLeft,
  CheckCircle,
  WarningCircle,
} from "@phosphor-icons/react/ssr";

function ResetForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/auth/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not reset password.");
        return;
      }
      setDone(true);
      setTimeout(() => router.push("/login"), 2500);
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  if (done) {
    return (
      <div className="flex flex-col items-center gap-3 border-y border-divider py-8 text-center">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-brass/45 text-brass-text">
          <CheckCircle className="h-5 w-5" weight="light" />
        </span>
        <h2 className="font-display text-[1.75rem] font-normal leading-tight tracking-[-0.01em]">
          Password updated.
        </h2>
        <p className="text-sm text-muted-foreground">
          Redirecting you to sign in…
        </p>
        <Button asChild variant="brand" className="mt-2 h-11 w-full rounded-lg">
          <Link href="/login">Sign in now</Link>
        </Button>
      </div>
    );
  }

  if (!token) {
    return (
      <div className="space-y-4 border-y border-divider py-6 text-center">
        <p className="text-sm leading-relaxed text-muted-foreground">
          This reset link is missing its token. Request a new link to continue.
        </p>
        <Button asChild variant="outline" className="h-11 w-full rounded-lg">
          <Link href="/forgot-password">Request a new link</Link>
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="mt-8 space-y-5">
      <div className="space-y-2">
        <Label
          htmlFor="rp-pass"
          className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground"
        >
          New password
        </Label>
        <Input
          id="rp-pass"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="At least 8 characters"
          minLength={8}
          required
          autoFocus
          autoComplete="new-password"
          className="h-11 rounded-lg border-border/80 bg-card px-4 text-[15px] shadow-none focus-visible:border-primary/60 focus-visible:ring-1 focus-visible:ring-primary/25"
        />
      </div>
      <div className="space-y-2">
        <Label
          htmlFor="rp-confirm"
          className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground"
        >
          Confirm new password
        </Label>
        <Input
          id="rp-confirm"
          type="password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          placeholder="Repeat password"
          minLength={8}
          required
          autoComplete="new-password"
          className="h-11 rounded-lg border-border/80 bg-card px-4 text-[15px] shadow-none focus-visible:border-primary/60 focus-visible:ring-1 focus-visible:ring-primary/25"
        />
      </div>
      {error && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive/[0.06] px-3.5 py-2.5 text-sm text-destructive"
        >
          <WarningCircle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
        </p>
      )}
      <Button
        type="submit"
        variant="brand"
        className="h-11 w-full rounded-lg"
        disabled={loading}
      >
        {loading && <CircleNotch className="h-4 w-4 animate-spin" />} Reset password
      </Button>
    </form>
  );
}

export default function ResetPasswordPage() {
  return (
    <AuthLayout>
      <div>
        <p className="flex items-center gap-3 text-[10.5px] font-medium uppercase tracking-[0.28em] text-muted-foreground">
          <span className="h-px w-6 bg-brass/70" aria-hidden="true" />
          Set a new password
        </p>
        <h2 className="mt-5 font-display text-[2.25rem] font-normal leading-[1.1] tracking-[-0.01em]">
          Choose a new password.
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          Make it at least 8 characters long.
        </p>
      </div>
      <Suspense
        fallback={
          <p className="text-center text-sm text-muted-foreground">Loading…</p>
        }
      >
        <ResetForm />
      </Suspense>
      <p className="mt-6 text-center text-sm">
        <Link
          href="/login"
          className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to sign in
        </Link>
      </p>
    </AuthLayout>
  );
}
