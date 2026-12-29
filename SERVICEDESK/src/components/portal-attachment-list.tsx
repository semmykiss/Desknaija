"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  DownloadSimple,
  FileArchive,
  FileXls,
  FileText,
  Files,
  Image as ImageIcon,
  CircleNotch,
  Trash,
} from "@phosphor-icons/react/ssr";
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

/** Pick an icon + tint that hints at the file kind. */
function fileKind(attachment: PortalVisibleAttachment): {
  icon: React.ComponentType<{ className?: string }>;
  tile: string;
} {
  const mime = attachment.mimeType.toLowerCase();
  const name = attachment.fileName.toLowerCase();
  if (mime.startsWith("image/"))
    return { icon: ImageIcon, tile: "bg-info/10 text-info ring-info/20" };
  if (mime === "application/pdf" || name.endsWith(".pdf"))
    return {
      icon: FileText,
      tile: "bg-destructive/10 text-destructive ring-destructive/20",
    };
  if (
    mime.includes("zip") ||
    mime.includes("compressed") ||
    /\.(zip|rar|7z|tar|gz)$/.test(name)
  )
    return {
      icon: FileArchive,
      tile: "bg-warning/10 text-warning ring-warning/25",
    };
  if (
    mime.includes("sheet") ||
    mime.includes("csv") ||
    /\.(xlsx?|csv)$/.test(name)
  )
    return {
      icon: FileXls,
      tile: "bg-success/10 text-success ring-success/20",
    };
  if (mime.startsWith("text/") || /\.(txt|md|log)$/.test(name))
    return {
      icon: FileText,
      tile: "bg-primary/10 text-primary ring-primary/20",
    };
  return { icon: Files, tile: "bg-muted text-muted-foreground ring-border/70" };
}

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
    if (!window.confirm(`Remove"${attachment.fileName}" from this request?`))
      return;
    setDeleting(attachment.id);
    setError("");
    try {
      const res = await fetch(
        `/api/portal/tickets/${ticketId}/attachments/${attachment.id}?token=${encodeURIComponent(token)}`,
        { method: "DELETE" },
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
        const { icon: Icon, tile } = fileKind(a);
        const isDeleting = deleting === a.id;
        return (
          <div
            key={a.id}
            className="group flex items-center gap-2.5 rounded-xl border border-border/70 bg-background/70 px-3 py-2 text-xs transition-all hover:border-primary/35 hover:bg-card hover:"
          >
            <span
              className={cn(
                "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset",
                tile,
              )}
            >
              <Icon className="h-3.5 w-3.5" />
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
              <span
                suppressHydrationWarning
                className="block text-[11px] text-muted-foreground"
              >
                {formatFileSize(a.sizeBytes)} · {formatRelative(a.createdAt)}
              </span>
            </span>
            <a
              href={href}
              download={a.fileName}
              aria-label={`Download ${a.fileName}`}
              className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
            >
              <DownloadSimple className="h-3.5 w-3.5" />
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
                {isDeleting ? (
                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>
        );
      })}
      {error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-1.5 text-xs text-destructive"
        >
          {error}
        </p>
      )}
    </div>
  );
}
