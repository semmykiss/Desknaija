"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AuthLayout } from "@/components/auth-layout";
import {
  CircleNotch,
  ArrowRight,
  Check,
} from "@phosphor-icons/react/ssr";

const PERKS = [
  "14-day free trial",
  "No credit card required",
  "Set up in a few minutes",
];

export default function SignupPage() {
  const router = useRouter();
  const [form, setForm] = useState({
    company: "",
    name: "",
    email: "",
    password: "",
  });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  function set(key: keyof typeof form, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    const res = await fetch("/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    const data = await res.json();
    setLoading(false);
    if (!res.ok) {
      setError(data.error ?? "Something went wrong.");
      return;
    }
    router.push("/login?registered=1");
  }

  return (
    <AuthLayout>
      <div>
        <p className="flex items-center gap-3 text-[10.5px] font-medium uppercase tracking-[0.28em] text-muted-foreground">
          <span className="h-px w-6 bg-brass/70" aria-hidden="true" />
          New workspace
        </p>
        <h2 className="mt-5 font-display text-[2.25rem] font-normal leading-[1.1] tracking-[-0.01em]">
          Create your workspace.
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          Start your 14-day free trial. No credit card needed.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="mt-8 space-y-4">
        <div className="space-y-2">
          <Label
            htmlFor="company"
            className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground"
          >
            Company name
          </Label>
          <Input
            id="company"
            value={form.company}
            onChange={(e) => set("company", e.target.value)}
            placeholder="Acme Ltd"
            autoComplete="organization"
            required
            className="h-11 rounded-lg border-border/80 bg-card px-4 text-[15px] shadow-none focus-visible:border-primary/60 focus-visible:ring-1 focus-visible:ring-primary/25"
          />
        </div>
        <div className="space-y-2">
          <Label
            htmlFor="name"
            className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground"
          >
            Your full name
          </Label>
          <Input
            id="name"
            value={form.name}
            onChange={(e) => set("name", e.target.value)}
            placeholder="Ada Okafor"
            autoComplete="name"
            required
            className="h-11 rounded-lg border-border/80 bg-card px-4 text-[15px] shadow-none focus-visible:border-primary/60 focus-visible:ring-1 focus-visible:ring-primary/25"
          />
        </div>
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
            value={form.email}
            onChange={(e) => set("email", e.target.value)}
            placeholder="you@company.com"
            autoComplete="email"
            required
            className="h-11 rounded-lg border-border/80 bg-card px-4 text-[15px] shadow-none focus-visible:border-primary/60 focus-visible:ring-1 focus-visible:ring-primary/25"
          />
        </div>
        <div className="space-y-2">
          <Label
            htmlFor="password"
            className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground"
          >
            Password
          </Label>
          <Input
            id="password"
            type="password"
            value={form.password}
            onChange={(e) => set("password", e.target.value)}
            placeholder="At least 8 characters"
            minLength={8}
            autoComplete="new-password"
            required
            className="h-11 rounded-lg border-border/80 bg-card px-4 text-[15px] shadow-none focus-visible:border-primary/60 focus-visible:ring-1 focus-visible:ring-primary/25"
          />
        </div>
        {error && (
          <p
            role="alert"
            className="rounded-lg border border-destructive/25 bg-destructive/[0.06] px-3.5 py-2.5 text-sm font-medium text-destructive"
          >
            {error}
          </p>
        )}
        <Button
          type="submit"
          variant="brand"
          className="h-11 w-full rounded-lg"
          disabled={loading}
        >
          {loading ? <CircleNotch className="h-4 w-4 animate-spin" /> : null} Create
          workspace
          {!loading && <ArrowRight className="h-4 w-4" />}
        </Button>
      </form>

      <ul className="mt-6 grid gap-2 border-t border-divider pt-5">
        {PERKS.map((perk) => (
          <li
            key={perk}
            className="flex items-center gap-2.5 text-xs text-muted-foreground"
          >
            <Check className="h-3.5 w-3.5 text-brass-text" aria-hidden="true" />
            {perk}
          </li>
        ))}
      </ul>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link
          href="/login"
          className="font-medium text-primary underline-offset-4 hover:underline"
        >
          Sign in
        </Link>
      </p>
    </AuthLayout>
  );
}
