"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthLayout } from "@/components/auth-layout";
import { Loader2, ArrowLeft, MailCheck, Mail, AlertCircle } from "lucide-react";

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
      <div className="mb-7 flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
          <Mail className="h-5 w-5" />
        </span>
        <div>
          <h2 className="text-[26px] font-bold tracking-tight">
            Forgot your password?
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Enter your work email and we&apos;ll send you a reset link.
          </p>
        </div>
      </div>

      {sent ? (
        <div className="space-y-4">
          <div className="flex flex-col items-center gap-2 rounded-xl border border-success/20 bg-success/10 p-4 text-center text-sm text-success">
            <MailCheck className="h-6 w-6" />
            <p>
              If an account exists for <strong>{email}</strong>, a reset link is
              on its way. It expires in 1 hour.
            </p>
          </div>
          {resetLink && (
            <div className="rounded-xl border border-warning/20 bg-warning/10 p-3 text-xs text-warning">
              <p className="mb-1.5 font-medium">
                Demo mode - no real email was sent. Use this link to reset your
                password:
              </p>
              <Link
                href={resetLink.replace(/^https?:\/\/[^/]+/, "")}
                className="break-all font-medium text-primary underline"
              >
                {resetLink}
              </Link>
            </div>
          )}
          <Button
            variant="outline"
            className="h-11 w-full"
            onClick={() => {
              setSent(false);
              setResetLink("");
            }}
          >
            Use a different email
          </Button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="fp-email">Work email</Label>
            <Input
              id="fp-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              autoComplete="email"
              required
              autoFocus
              className="h-11"
            />
          </div>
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
            {loading && <Loader2 className="h-4 w-4 animate-spin" />} Send reset
            link
          </Button>
        </form>
      )}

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
