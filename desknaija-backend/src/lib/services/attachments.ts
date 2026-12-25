/**
 * ticket attachments.
 *
 * Files are stored on disk under ATTACHMENT_DIR (default ./uploads) with a
 * tenant/ticket-scoped storage key; the `attachments` table is the metadata +
 * scan ledger. Every upload is virus-scanned before it is announced:
 *
 *   - ATTACHMENT_AV_COMMAND unset  → stub scanner (accepts, marks "no AV configured").
 *                                    Fine for local dev; production MUST set a real
 *                                    scanner, e.g. `clamdscan --no-summary`.
 *   - ATTACHMENT_AV_COMMAND set    → the command runs with the file path; exit 0 =
 *                                    clean, exit 1 = infected, anything else = failed.
 *                                    Scanner errors FAIL CLOSED (upload rejected).
 *
 * Attachments are soft-deleted only, so ticket history stays intact.
 */
import { createHash, randomUUID } from "crypto";
import { spawn } from "child_process";
import { readFile, writeFile, unlink, mkdir } from "fs/promises";
import path from "path";
import { db } from "@/lib/db";
import { attachments } from "@/lib/db/schema";
import { and, eq, desc } from "drizzle-orm";
import { ServiceError } from "./errors";
import { writeAudit } from "@/lib/audit";
import type { Actor } from "@/lib/authz/policy";

/* -------------------------------------------------------------------------- */
/* Policy (pure - unit tested)                                                */
/* -------------------------------------------------------------------------- */

/** Extension → allowed MIME types. Anything not listed is rejected. */
export const ALLOWED_MIME_TYPES: Record<string, string[]> = {
  ".jpg": ["image/jpeg"],
  ".jpeg": ["image/jpeg"],
  ".png": ["image/png"],
  ".gif": ["image/gif"],
  ".webp": ["image/webp"],
  ".pdf": ["application/pdf"],
  ".doc": ["application/msword"],
  ".docx": [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ],
  ".xls": ["application/vnd.ms-excel"],
  ".xlsx": [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ],
  ".ppt": ["application/vnd.ms-powerpoint"],
  ".pptx": [
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ],
  ".txt": ["text/plain"],
  ".csv": ["text/csv", "text/plain"],
  ".zip": ["application/zip", "application/x-zip-compressed"],
};

export const MAX_ATTACHMENT_MB_DEFAULT = 10;

export function maxAttachmentBytes(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = Number(env.ATTACHMENT_MAX_MB);
  const mb = Number.isFinite(raw) && raw > 0 ? raw : MAX_ATTACHMENT_MB_DEFAULT;
  return Math.round(mb * 1024 * 1024);
}

export type UploadDecision =
  | { ok: true; extension: string }
  | { ok: false; error: string; status: number };

/** Validate an upload's name/size/MIME against the policy. Pure. */
export function decideUpload(params: {
  fileName: string;
  sizeBytes: number;
  mimeType: string;
  maxBytes: number;
}): UploadDecision {
  const { fileName, sizeBytes, mimeType, maxBytes } = params;
  if (!fileName || fileName.length > 255)
    return {
      ok: false,
      error: "File name is missing or too long",
      status: 400,
    };
  const extension = path.extname(fileName).toLowerCase();
  if (
    !extension ||
    !Object.prototype.hasOwnProperty.call(ALLOWED_MIME_TYPES, extension)
  ) {
    return { ok: false, error: "File type is not allowed", status: 400 };
  }
  if (sizeBytes <= 0) return { ok: false, error: "File is empty", status: 400 };
  if (sizeBytes > maxBytes) {
    return {
      ok: false,
      error: `File is larger than the ${Math.round(maxBytes / (1024 * 1024))} MB limit`,
      status: 413,
    };
  }
  const allowed = ALLOWED_MIME_TYPES[extension];
  // Browsers sometimes send generic/odd MIME types; trust the extension allowlist
  // but refuse only when the provided MIME is present and contradicts the list.
  if (
    mimeType &&
    mimeType !== "application/octet-stream" &&
    !allowed.includes(mimeType)
  ) {
    return {
      ok: false,
      error: "File type does not match its extension",
      status: 400,
    };
  }
  return { ok: true, extension };
}

/** Map a scanner exit code to an outcome. Pure. */
export function decideScanOutcome(
  exitCode: number | null,
  signal?: string,
): { status: "clean" | "infected" | "failed"; detail?: string } {
  if (exitCode === 0) return { status: "clean" };
  if (exitCode === 1)
    return { status: "infected", detail: "The scanner reported a threat" };
  return {
    status: "failed",
    detail: `Scanner error (exit ${exitCode ?? "n/a"}${signal ? `, signal ${signal}` : ""})`,
  };
}

/** Build a safe on-disk name from an uploaded file name. Pure. */
export function safeDiskName(fileName: string): string {
  const base = path
    .basename(fileName)
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(0, 100);
  return base || "file";
}

/* -------------------------------------------------------------------------- */
/* Storage + scanning                                                         */
/* -------------------------------------------------------------------------- */

export function attachmentDir(): string {
  return process.env.ATTACHMENT_DIR ?? path.join(process.cwd(), "uploads");
}

export function buildStorageKey(
  tenantId: string,
  ticketId: string,
  fileName: string,
): string {
  return `${tenantId}/${ticketId}/${randomUUID()}-${safeDiskName(fileName)}`;
}

export async function storeFile(
  storageKey: string,
  data: Buffer,
): Promise<string> {
  const fullPath = path.join(attachmentDir(), storageKey);
  await mkdir(path.dirname(fullPath), { recursive: true });
  await writeFile(fullPath, data);
  return fullPath;
}

export async function removeFile(storageKey: string): Promise<void> {
  try {
    await unlink(path.join(attachmentDir(), storageKey));
  } catch {
    // best effort
  }
}

export async function readStoredFile(
  storageKey: string,
): Promise<Buffer | null> {
  try {
    return await readFile(path.join(attachmentDir(), storageKey));
  } catch {
    return null;
  }
}

export function sha256Of(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export type ScanResult = {
  status: "clean" | "infected" | "failed";
  detail?: string;
};

/** Run the configured scanner (or the dev stub) against a stored file. */
export async function scanFile(fullPath: string): Promise<ScanResult> {
  const command = process.env.ATTACHMENT_AV_COMMAND;
  if (!command) {
    return {
      status: "clean",
      detail:
        "No AV scanner configured (stub) - set ATTACHMENT_AV_COMMAND in production",
    };
  }
  return new Promise<ScanResult>((resolve) => {
    const child = spawn(command, [JSON.stringify(fullPath)], { shell: true });
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGKILL");
      resolve({ status: "failed", detail: "Scanner timed out" });
    }, 30_000);
    child.on("error", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ status: "failed", detail: "Scanner could not be started" });
    });
    child.on("close", (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(decideScanOutcome(code, signal ?? undefined));
    });
  });
}

/* -------------------------------------------------------------------------- */
/* Service                                                                    */
/* -------------------------------------------------------------------------- */

export type AttachmentRow = typeof attachments.$inferSelect;

export async function listTicketAttachments(
  tenantId: string,
  ticketId: string,
): Promise<AttachmentRow[]> {
  return db
    .select()
    .from(attachments)
    .where(
      and(
        eq(attachments.tenantId, tenantId),
        eq(attachments.ticketId, ticketId),
        eq(attachments.isDeleted, false),
      ),
    )
    .orderBy(desc(attachments.createdAt));
}

type PersistAttachmentParams = {
  tenantId: string;
  ticketId: string;
  messageId?: string | null;
  uploaderId: string | null;
  auditActorId: string | null;
  auditActorName: string;
  fileName: string;
  mimeType: string;
  data: Buffer;
  auditDetails?: Record<string, unknown>;
};

/** Shared upload pipeline: policy check -> disk -> pending ledger row -> AV scan -> audit. */
async function persistScannedAttachment(
  params: PersistAttachmentParams,
): Promise<AttachmentRow> {
  const { tenantId, ticketId } = params;
  const decision = decideUpload({
    fileName: params.fileName,
    sizeBytes: params.data.length,
    mimeType: params.mimeType,
    maxBytes: maxAttachmentBytes(),
  });
  if (!decision.ok) throw new ServiceError(decision.status, decision.error);

  const storageKey = buildStorageKey(tenantId, ticketId, params.fileName);
  const fullPath = await storeFile(storageKey, params.data);

  // Register as pending first, then scan; the row survives quarantine for audit.
  const [row] = await db
    .insert(attachments)
    .values({
      tenantId,
      ticketId,
      messageId: params.messageId ?? null,
      uploaderId: params.uploaderId,
      fileName: params.fileName.slice(0, 255),
      mimeType: params.mimeType || "application/octet-stream",
      sizeBytes: params.data.length,
      sha256: sha256Of(params.data),
      storageKey,
      scanStatus: "pending",
    })
    .returning();

  const scan = await scanFile(fullPath);
  const [updated] = await db
    .update(attachments)
    .set({
      scanStatus: scan.status,
      scanDetail: scan.detail?.slice(0, 500) ?? null,
      scannedAt: new Date(),
    })
    .where(eq(attachments.id, row.id))
    .returning();

  if (scan.status === "infected" || scan.status === "failed") {
    // Fail closed: remove the bytes, keep the ledger row, refuse the upload.
    await removeFile(storageKey);
    await db
      .update(attachments)
      .set({ isDeleted: true })
      .where(eq(attachments.id, row.id));
    await writeAudit({
      tenantId,
      actorId: params.auditActorId,
      actorName: params.auditActorName,
      action:
        scan.status === "infected"
          ? "attachment.infected"
          : "attachment.scan_failed",
      entityType: "attachment",
      entityId: row.id,
      details: {
        ticketId,
        fileName: params.fileName,
        detail: scan.detail ?? null,
        ...(params.auditDetails ?? {}),
      },
    });
    throw new ServiceError(
      scan.status === "infected" ? 422 : 503,
      scan.status === "infected"
        ? "This file was detected as malicious and was not saved"
        : "Virus scanner unavailable - the file was not saved. Try again later.",
    );
  }

  await writeAudit({
    tenantId,
    actorId: params.auditActorId,
    actorName: params.auditActorName,
    action: "attachment.uploaded",
    entityType: "attachment",
    entityId: updated.id,
    details: {
      ticketId,
      fileName: params.fileName,
      sizeBytes: params.data.length,
      scanStatus: scan.status,
      ...(params.auditDetails ?? {}),
    },
  });
  return updated;
}

export async function createAttachment(params: {
  actor: Actor;
  ticketId: string;
  messageId?: string | null;
  fileName: string;
  mimeType: string;
  data: Buffer;
}): Promise<AttachmentRow> {
  const { actor, ticketId } = params;
  return persistScannedAttachment({
    tenantId: actor.tenantId,
    ticketId,
    messageId: params.messageId ?? null,
    uploaderId: actor.userId,
    auditActorId: actor.userId,
    auditActorName: actor.name,
    fileName: params.fileName,
    mimeType: params.mimeType,
    data: params.data,
  });
}

/**
 * Attachment uploaded by a customer through the token-gated portal: there is
 * no staff `users` row, so `uploaderId` stays null (the portal token + ticket
 * is the authorisation) and the audit entry records the customer name.
 */
export async function createPortalAttachment(params: {
  tenantId: string;
  ticketId: string;
  messageId?: string | null;
  uploaderName?: string;
  fileName: string;
  mimeType: string;
  data: Buffer;
}): Promise<AttachmentRow> {
  return persistScannedAttachment({
    tenantId: params.tenantId,
    ticketId: params.ticketId,
    messageId: params.messageId ?? null,
    uploaderId: null,
    auditActorId: null,
    auditActorName: params.uploaderName?.trim() || "Customer",
    fileName: params.fileName,
    mimeType: params.mimeType,
    data: params.data,
    auditDetails: { portal: true },
  });
}

/** Fetch an attachment scoped to one tenant + parent ticket. */
export async function getTicketAttachment(
  tenantId: string,
  ticketId: string,
  id: string,
): Promise<AttachmentRow | null> {
  const [row] = await db
    .select()
    .from(attachments)
    .where(
      and(
        eq(attachments.id, id),
        eq(attachments.tenantId, tenantId),
        eq(attachments.ticketId, ticketId),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Customer soft-delete of their own portal upload (token-gated by the caller). */
export async function softDeletePortalAttachment(params: {
  tenantId: string;
  ticketId: string;
  attachment: AttachmentRow;
  actorName?: string;
}): Promise<void> {
  await db
    .update(attachments)
    .set({ isDeleted: true })
    .where(eq(attachments.id, params.attachment.id));
  await writeAudit({
    tenantId: params.tenantId,
    actorId: null,
    actorName: params.actorName?.trim() || "Customer",
    action: "attachment.deleted",
    entityType: "attachment",
    entityId: params.attachment.id,
    details: {
      ticketId: params.ticketId,
      fileName: params.attachment.fileName,
      portal: true,
    },
  });
}

export async function getAttachment(
  tenantId: string,
  id: string,
): Promise<AttachmentRow | null> {
  const [row] = await db
    .select()
    .from(attachments)
    .where(and(eq(attachments.id, id), eq(attachments.tenantId, tenantId)))
    .limit(1);
  return row ?? null;
}

export async function softDeleteAttachment(
  actor: Actor,
  row: AttachmentRow,
): Promise<void> {
  await db
    .update(attachments)
    .set({ isDeleted: true })
    .where(eq(attachments.id, row.id));
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "attachment.deleted",
    entityType: "attachment",
    entityId: row.id,
    details: { ticketId: row.ticketId, fileName: row.fileName },
  });
}
