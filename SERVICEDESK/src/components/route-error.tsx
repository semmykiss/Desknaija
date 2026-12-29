"use client";

import { useEffect } from "react";
import {
  Warning,
  ArrowUUpLeft,
} from "@phosphor-icons/react/ssr";
import { Button } from "@/components/ui/button";

interface RouteErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
  title?: string;
  description?: string;
  homeHref?: string;
  homeLabel?: string;
}

/**
 * Shared recovery panel for route-level error boundaries. Keeps users in the
 * app with a one-click retry (re-runs the failed server segment) instead of a
 * dead end.
 */
export function RouteError({
  error,
  reset,
  title = "This page couldn't load",
  description = "Something went wrong while loading this view. Your data is safe — try again, and if it keeps happening, reload the page.",
  homeHref,
  homeLabel = "Back to dashboard",
}: RouteErrorProps) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="mx-auto flex max-w-lg flex-col items-center justify-center gap-3 rounded-xl border border-border bg-card px-6 py-12 text-center"
    >
      <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-border bg-muted/50 text-destructive">
        <Warning className="h-5 w-5" aria-hidden="true" />
      </div>
      <h1 className="text-base font-semibold tracking-tight">{title}</h1>
      <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
        {description}
      </p>
      {error.digest && (
        <p className="font-mono text-[11px] text-muted-foreground/80">
          Reference: {error.digest}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
        <Button type="button" variant="brand" onClick={() => reset()}>
          <ArrowUUpLeft className="h-4 w-4" aria-hidden="true" />
          Try again
        </Button>
        {homeHref && (
          <Button asChild variant="outline">
            <a href={homeHref}>{homeLabel}</a>
          </Button>
        )}
      </div>
    </div>
  );
}
