"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthLayout } from "@/components/auth-layout";
import {
  CircleNotch,
  ArrowLeft,
  WarningCircle,
} from "@phosphor-icons/react/ssr";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [resetLink, setResetLink] = useState("");
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/auth/forgot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Something went wrong.");
        return;
      }
      setSent(true);
      if (data.resetLink) setResetLink(data.resetLink);
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthLayout>
      <div>
        <p className="flex items-center gap-3 text-[10.5px] font-medium uppercase tracking-[0.28em] text-muted-foreground">
          <span className="h-px w-6 bg-brass/70" aria-hidden="true" />
          Password recovery
        </p>
        <h2 className="mt-5 font-display text-[2.25rem] font-normal leading-[1.1] tracking-[-0.01em]">
          Forgot your password?
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          Enter your work email and we&apos;ll send you a reset link.
        </p>
      </div>

      {sent ? (
        <div className="mt-8 space-y-4">
          <div className="flex flex-col items-center gap-2 border-y border-divider py-6 text-center text-sm text-foreground">
            <span className="mb-1 flex h-11 w-11 items-center justify-center rounded-full border border-brass/45 text-brass-text">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-5 w-5"
                aria-hidden="true"
              >
                <path d="M22 13V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v12c0 1.1.9 2 2 2h8" />
                <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
                <path d="m16 19 2 2 4-4" />
              </svg>
            </span>
            <p className="leading-relaxed text-muted-foreground">
              If an account exists for{" "}
              <strong className="font-semibold text-foreground">{email}</strong>,
              a reset link is on its way. It expires in 1 hour.
            </p>
          </div>
          {resetLink && (
            <div className="rounded-lg border border-warning/25 bg-warning/[0.07] p-3.5 text-xs leading-relaxed text-foreground">
              <p className="mb-1.5 font-medium text-brass-text">
                Demo mode - no real email was sent. Use this link to reset your
                password:
              </p>
              <Link
                href={resetLink.replace(/^https?:\/\/[^/]+/, "")}
                className="break-all font-medium text-primary underline underline-offset-2"
              >
                {resetLink}
              </Link>
            </div>
          )}
          <Button
            variant="outline"
            className="h-11 w-full rounded-lg"
            onClick={() => {
              setSent(false);
              setResetLink("");
            }}
          >
            Use a different email
          </Button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="mt-8 space-y-5">
          <div className="space-y-2">
            <Label
              htmlFor="fp-email"
              className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground"
            >
              Work email
            </Label>
            <Input
              id="fp-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              autoComplete="email"
              required
              autoFocus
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
            {loading && <CircleNotch className="h-4 w-4 animate-spin" />} Send reset
            link
          </Button>
        </form>
      )}

      <p className="mt-6 text-center text-sm">
        <Link
          href="/login"
          className="inline-flex items-center gap-1.5 font-medium text-primary underline-offset-4 hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to sign in
        </Link>
      </p>
    </AuthLayout>
  );
}
