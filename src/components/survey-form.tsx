"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";

const LABELS = ["Very bad", "Bad", "Okay", "Good", "Excellent"];

export function SurveyForm({ token }: { token: string }) {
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
        body: JSON.stringify({ token, rating, comment }),
      });
      const data = await res.json();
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
        <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-500" />
        <h2 className="mt-3 text-xl font-semibold">Thank you for your feedback!</h2>
        <p className="mt-1 text-sm text-muted-foreground">Your rating helps the support team keep improving.</p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <div>
        <p className="mb-2 text-sm font-medium">How would you rate the support you received?</p>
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
                className="rounded-lg p-1 transition hover:scale-110"
                aria-label={`${n} stars — ${LABELS[n - 1]}`}
              >
                <svg viewBox="0 0 24 24" className={cn("h-10 w-10", active ? "fill-amber-400 stroke-amber-500" : "fill-slate-200 stroke-slate-300")} strokeWidth="1">
                  <path d="M12 2l2.9 6.26 6.86.6-5.2 4.52 1.56 6.72L12 16.6l-6.12 3.5L7.44 13.4l-5.2-4.52 6.86-.6L12 2z" />
                </svg>
              </button>
            );
          })}
        </div>
        <p className="mt-1 h-5 text-center text-sm font-medium text-amber-600">{(hover || rating) > 0 ? LABELS[(hover || rating) - 1] : ""}</p>
      </div>
      <div>
        <label htmlFor="survey-comment" className="text-sm font-medium">Any comments? (optional)</label>
        <Textarea id="survey-comment" value={comment} onChange={(e) => setComment(e.target.value)} rows={3} placeholder="Tell us more about your experience…" className="mt-1.5" />
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button type="submit" className="gradient-brand w-full" disabled={loading || !rating}>
        {loading && <Loader2 className="h-4 w-4 animate-spin" />} Submit feedback
      </Button>
    </form>
  );
}
