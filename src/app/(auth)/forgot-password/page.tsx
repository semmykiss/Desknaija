"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Loader2, ArrowLeft, MailCheck } from "lucide-react";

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
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <div className="w-full max-w-md">
        <Link href="/" className="mb-8 flex items-center justify-center gap-2">
          <div className="gradient-brand flex h-9 w-9 items-center justify-center rounded-xl font-bold text-white">D</div>
          <span className="text-xl font-bold">DeskNaija</span>
        </Link>
        <Card>
          <CardHeader className="text-center">
            <CardTitle className="text-2xl">Forgot your password?</CardTitle>
            <CardDescription>Enter your work email and we&apos;ll send you a reset link.</CardDescription>
          </CardHeader>
          <CardContent>
            {sent ? (
              <div className="space-y-4">
                <div className="flex flex-col items-center gap-2 rounded-lg bg-emerald-50 p-4 text-center text-sm text-emerald-800">
                  <MailCheck className="h-6 w-6" />
                  If an account exists for <strong>{email}</strong>, a reset link is on its way. It expires in 1 hour.
                </div>
                {resetLink && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    <p className="mb-1.5 font-medium">Demo mode — no real email was sent. Use this link to reset your password:</p>
                    <Link href={resetLink.replace(/^https?:\/\/[^/]+/, "")} className="break-all font-medium text-primary underline">{resetLink}</Link>
                  </div>
                )}
                <Button variant="outline" className="w-full" onClick={() => { setSent(false); setResetLink(""); }}>
                  Use a different email
                </Button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="fp-email">Work email</Label>
                  <Input id="fp-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" required autoFocus />
                </div>
                {error && <p className="text-sm text-destructive">{error}</p>}
                <Button type="submit" className="w-full gradient-brand" disabled={loading}>
                  {loading && <Loader2 className="h-4 w-4 animate-spin" />} Send reset link
                </Button>
              </form>
            )}
            <p className="mt-6 text-center text-sm">
              <Link href="/login" className="inline-flex items-center gap-1 font-medium text-primary hover:underline"><ArrowLeft className="h-3.5 w-3.5" /> Back to sign in</Link>
            </p>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
