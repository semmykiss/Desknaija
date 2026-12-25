"use client";

import { RouteError } from "@/components/route-error";

export default function RootError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-6">
      <RouteError
        error={error}
        reset={reset}
        title="Something went wrong"
        description="This page hit an unexpected error. Try again, or reload the page if the problem continues."
      />
    </main>
  );
}
