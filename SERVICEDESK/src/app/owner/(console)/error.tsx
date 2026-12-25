"use client";

import { RouteError } from "@/components/route-error";

export default function OwnerConsoleError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="p-4 sm:p-6">
      <RouteError
        error={error}
        reset={reset}
        title="This console view couldn't load"
        homeHref="/owner"
        homeLabel="Back to overview"
      />
    </div>
  );
}
