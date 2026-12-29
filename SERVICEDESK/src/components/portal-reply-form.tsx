"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  WarningCircle,
  CircleNotch,
  Paperclip,
  PaperPlaneTilt,
  UploadSimple,
  X,
} from "@phosphor-icons/react/ssr";
import { cn } from "@/lib/utils";
import { formatFileSize } from "@/lib/portal-shared";

const MAX_FILES = 5;

export function PortalReplyForm({
  ticketId,
  token,
  tenantSlug,
  attachmentsEnabled = false,
  maxAttachmentMb = 10,
  disabled,
}: {
  ticketId: string;
  token: string;
  tenantSlug?: string;
  attachmentsEnabled?: boolean;
  maxAttachmentMb?: number;
  disabled?: boolean;
}) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);

  function handleFiles(list: FileList | null) {
    setFiles(list ? Array.from(list).slice(0, MAX_FILES + 1) : []);
    setError("");
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim()) {
      setError("Please write a message.");
      return;
    }
    if (files.length > MAX_FILES) {
      setError(`You can attach up to ${MAX_FILES} files at once.`);
      return;
    }
    if (files.some((f) => f.size > maxAttachmentMb * 1024 * 1024)) {
      setError(`Each file must be ${maxAttachmentMb} MB or smaller.`);
      return;
    }

    setLoading(true);
    setError("");
    setNotice("");
    try {
      const endpoint = `/api/portal/tickets/${ticketId}/reply`;
      let res: Response;
      if (files.length > 0) {
        const fd = new FormData();
        fd.append("token", token);
        fd.append("body", body);
        if (tenantSlug) fd.append("tenant", tenantSlug);
        for (const file of files) fd.append("attachments", file, file.name);
        res = await fetch(endpoint, { method: "POST", body: fd });
      } else {
        res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            token,
            body,
            ...(tenantSlug ? { tenant: tenantSlug } : {}),
          }),
        });
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Could not send your reply.");
        return;
      }
      setBody("");
      setFiles([]);
      setFileInputKey((k) => k + 1);
      if (
        Array.isArray(data.attachmentErrors) &&
        data.attachmentErrors.length > 0
      ) {
        setNotice(
          `Reply sent, but some files were not attached: ${data.attachmentErrors.join(";")}`,
        );
      }
      router.refresh();
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor="portal-reply-body" className="sr-only">
          Your reply
        </Label>
        <Textarea
          id="portal-reply-body"
          className="rounded-xl"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={4}
          maxLength={5000}
          placeholder={
            disabled
              ? "This ticket is resolved. Replying will reopen it."
              : "Write a reply to the support team…"
          }
          required
        />
      </div>

      {attachmentsEnabled && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor="portal-reply-files"
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                handleFiles(e.dataTransfer?.files ?? null);
              }}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1.5 rounded border-2 border-dashed px-3.5 py-1.5 text-xs font-medium transition-all",
                dragOver
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border/80 bg-muted/25 text-muted-foreground hover:border-primary/50 hover:text-foreground",
              )}
            >
              <UploadSimple className="h-3.5 w-3.5" />
              {files.length
                ? `${files.length} file${files.length > 1 ? "s" : ""} selected`
                : "Attach files or drag & drop"}
              <input
                key={fileInputKey}
                id="portal-reply-files"
                type="file"
                multiple
                className="sr-only"
                onChange={(e) => handleFiles(e.target.files)}
              />
            </label>
            <span className="text-[11px] text-muted-foreground">
              Up to {MAX_FILES} files, {maxAttachmentMb} MB each
            </span>
          </div>
          {files.length > 0 && (
            <ul className="space-y-1.5">
              {files.map((f, i) => (
                <li
                  key={`${f.name}-${i}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-card px-3 py-2 text-xs"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                      <Paperclip className="h-3 w-3" />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate font-medium">
                        {f.name}
                      </span>
                      <span className="block text-[11px] text-muted-foreground">
                        {formatFileSize(f.size)}
                      </span>
                    </span>
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove ${f.name}`}
                    onClick={() => {
                      setFiles((prev) => prev.filter((_, idx) => idx !== i));
                      setFileInputKey((k) => k + 1);
                    }}
                    className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {error && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-destructive/20 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive"
        >
          <WarningCircle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="flex items-start gap-2 rounded-xl border border-warning/25 bg-warning/10 px-3.5 py-2.5 text-sm text-warning"
        >
          <WarningCircle className="mt-0.5 h-4 w-4 shrink-0" /> {notice}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          {disabled
            ? "Replying to a resolved or closed ticket reopens it."
            : "We'll email the support team right away."}
        </p>
        <Button
          type="submit"
          variant="brand"
          className="rounded-xl"
          disabled={loading || !body.trim()}
        >
          {loading ? (
            <>
              <CircleNotch className="h-4 w-4 animate-spin" /> Sending…
            </>
          ) : (
            <>
              <PaperPlaneTilt className="h-4 w-4" /> PaperPlaneTilt reply
            </>
          )}
        </Button>
      </div>
    </form>
  );
}
