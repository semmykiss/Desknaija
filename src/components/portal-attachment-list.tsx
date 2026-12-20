"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Download, FileText, Image as ImageIcon, Loader2, Trash2 } from "lucide-react";
import { cn, formatRelative } from "@/lib/utils";
import { formatFileSize } from "@/lib/portal-shared";

export type PortalVisibleAttachment = {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string | Date;
  /** Uploaded by the customer (customer may delete it). */
  deletable: boolean;
};

export function PortalAttachmentList({
  ticketId,
  token,
  attachments,
  className,
}: {
  ticketId: string;
  token: string;
  attachments: PortalVisibleAttachment[];
  className?: string;
}) {
  const router = useRouter();
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState("");

  if (attachments.length === 0) return null;

  async function remove(attachment: PortalVisibleAttachment) {
    if (!window.confirm(`Remove "${attachment.fileName}" from this request?`)) return;
    setDeleting(attachment.id);
    setError("");
    try {
      const res = await fetch(
        `/api/portal/tickets/${ticketId}/attachments/${attachment.id}?token=${encodeURIComponent(token)}`,
        { method: "DELETE" }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Could not remove the file.");
        return;
      }
      router.refresh();
    } catch {
      setError("Could not remove the file. Please try again.");
    } finally {
      setDeleting(null);
    }
  }

  return (
    <div className={cn("space-y-1.5", className)}>
      {attachments.map((a) => {
        const href = `/api/portal/tickets/${ticketId}/attachments/${a.id}?token=${encodeURIComponent(token)}`;
        const isImage = a.mimeType.startsWith("image/");
        const isDeleting = deleting === a.id;
        return (
          <div
            key={a.id}
            className="flex items-center gap-2.5 rounded-lg border border-border/70 bg-background/70 px-3 py-2 text-xs"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
              {isImage ? <ImageIcon className="h-3.5 w-3.5" /> : <FileText className="h-3.5 w-3.5" />}
            </span>
            <span className="min-w-0 flex-1">
              <a
                href={href}
                download={a.fileName}
                className="block truncate font-medium text-foreground hover:text-primary hover:underline"
                title={`Download ${a.fileName}`}
              >
                {a.fileName}
              </a>
              <span className="block text-[11px] text-muted-foreground">
                {formatFileSize(a.sizeBytes)} · {formatRelative(a.createdAt)}
              </span>
            </span>
            <a
              href={href}
              download={a.fileName}
              aria-label={`Download ${a.fileName}`}
              className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Download className="h-3.5 w-3.5" />
            </a>
            {a.deletable && (
              <button
                type="button"
                onClick={() => remove(a)}
                disabled={isDeleting}
                aria-label={`Remove ${a.fileName}`}
                title="Remove file"
                className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
              >
                {isDeleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
              </button>
            )}
          </div>
        );
      })}
      {error && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
