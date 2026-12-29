"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { CircleNotch, Lock, PaperPlaneTilt } from "@phosphor-icons/react/ssr";

/**
 * Supervisor Monitor internal note composer.
 *
 * Writes only to the monitor notes endpoint (always an internal note). It
 * never calls chat reply, typing, presence or read-state endpoints, so the
 * visitor is never alerted and cannot receive the note.
 */
export function MonitorInternalNoteComposer({
  conversationId,
  assigneeName,
}: {
  conversationId: string;
  assigneeName?: string | null;
}) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmed = body.trim();

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!trimmed || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/monitor/chats/${conversationId}/notes`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: trimmed }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        setError(data?.error ?? "Could not save the internal note.");
        return;
      }
      setBody("");
      router.refresh();
    } catch {
      setError("Could not save the internal note.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label
          htmlFor="monitor-internal-note"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground"
        >
          <Lock className="h-3.5 w-3.5 text-status-pending" aria-hidden="true" />
          Internal note for the handling agent
        </label>
        <span className="text-[11px] text-muted-foreground">
          {body.length}/2000
        </span>
      </div>
      <Textarea
        id="monitor-internal-note"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        maxLength={2000}
        rows={3}
        disabled={saving}
        placeholder={
          assigneeName
            ? `Leave private coaching or QA context for ${assigneeName}...`
            : "Leave private coaching or QA context for the handling agent..."
        }
        className="min-h-[84px] bg-muted/30 text-[13px]"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-lg text-[11px] leading-relaxed text-muted-foreground">
          Staff-only: only the agent handling this chat can see it in the
          conversation notes. No chat reply is sent and the visitor is never
          notified.
        </p>
        <Button
          type="submit"
          size="sm"
          disabled={!trimmed || saving}
          className="shrink-0"
        >
          {saving ? (
            <CircleNotch className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <PaperPlaneTilt className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {saving ? "Saving..." : "Add internal note"}
        </Button>
      </div>
      {error && (
        <p className="text-[11px] font-medium text-destructive" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
