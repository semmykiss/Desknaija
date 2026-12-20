"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, CheckCircle2, Star } from "lucide-react";
import { cn } from "@/lib/utils";
import { portalHref } from "@/lib/portal-shared";

const LABELS = ["Very bad", "Bad", "Okay", "Good", "Excellent"];

export function SurveyForm({ token, tenantSlug }: { token: string; tenantSlug?: string }) {
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState("");
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!rating) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/portal/survey", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, rating, comment, ...(tenantSlug ? { tenant: tenantSlug } : {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Could not submit feedback.");
        return;
      }
      setDone(true);
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  if (done) {
    return (
      <div className="py-6 text-center">
        <CheckCircle2 className="mx-auto h-12 w-12 text-success" />
        <h2 className="mt-3 text-xl font-semibold">Thank you for your feedback!</h2>
        <p className="mt-1 text-sm text-muted-foreground">Your rating helps the support team keep improving.</p>
        <Button asChild variant="outline" size="sm" className="mt-5">
          <Link href={portalHref("/portal", tenantSlug)}>Back to the help centre</Link>
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <div>
        <p className="mb-2 text-center text-sm font-medium">How would you rate the support you received?</p>
        <div className="flex justify-center gap-2">
          {[1, 2, 3, 4, 5].map((n) => {
            const active = (hover || rating) >= n;
            return (
              <button
                key={n}
                type="button"
                onClick={() => setRating(n)}
                onMouseEnter={() => setHover(n)}
                onMouseLeave={() => setHover(0)}
                onFocus={() => setHover(n)}
                onBlur={() => setHover(0)}
                className="rounded-lg p-1 transition hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                aria-label={`${n} stars - ${LABELS[n - 1]}`}
                aria-pressed={rating === n}
              >
                <Star className={cn("h-10 w-10 transition-colors", active ? "fill-warning text-warning" : "text-muted-foreground/40")} />
              </button>
            );
          })}
        </div>
        <p className="mt-1 h-5 text-center text-sm font-medium text-warning">
          {(hover || rating) > 0 ? LABELS[(hover || rating) - 1] : ""}
        </p>
      </div>
      <div>
        <label htmlFor="survey-comment" className="text-sm font-medium">
          Any comments? (optional)
        </label>
        <Textarea
          id="survey-comment"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          rows={3}
          maxLength={1000}
          placeholder="Tell us more about your experience."
          className="mt-1.5"
        />
      </div>
      {error && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <Button type="submit" variant="brand" className="w-full" disabled={loading || !rating}>
        {loading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" /> Sending…
          </>
        ) : (
          "Submit feedback"
        )}
      </Button>
    </form>
  );
}
