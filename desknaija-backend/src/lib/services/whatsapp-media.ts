/**
 * Inbound WhatsApp media processing (Phase 4).
 *
 * Webhook ingestion stores a durable `whatsapp_media_jobs` row; the worker's
 * `whatsapp-media` queue calls this processor through the authenticated
 * internal route. Processing:
 *
 *   1. resolves the tenant connection and decrypts its access token,
 *   2. asks the official Graph API for the media URL,
 *   3. downloads the bytes only from allowed Meta hosts with a hard size cap,
 *   4. validates MIME/extension against the attachment allow-list,
 *   5. stores + virus-scans the file as a private ticket attachment,
 *   6. links the attachment back to the ticket message and job.
 *
 * Permanent failures (unsupported type, too large, bad URL, infected file)
 * mark the job/message failed without retrying. Transient failures leave the
 * job pending and throw so the worker retries with backoff.
 */
import path from "node:path";
import { and, eq, lt, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  attachments,
  channelConnections,
  tenants,
  whatsappMediaJobs,
  whatsappMessages,
} from "@/lib/db/schema";
import { writeAudit } from "@/lib/audit";
import { decryptSecret } from "@/lib/crypto/secrets";
import { isFeatureEnabled } from "@/lib/features";
import { ServiceError } from "@/lib/services/errors";
import {
  ALLOWED_MIME_TYPES,
  createInboundWhatsAppAttachment,
  decideUpload,
  maxAttachmentBytes,
  safeDiskName,
} from "@/lib/services/attachments";
import {
  downloadWhatsAppMedia,
  getWhatsAppMediaInfo,
  isAllowedWhatsAppMediaUrl,
  resolveWhatsAppConfig,
  whatsappMaxMediaBytes,
} from "@/lib/channels/whatsapp";

export const WHATSAPP_MEDIA_STALE_MS = 5 * 60 * 1000;

type MimeInfo = { extension: string; allowed: boolean };

const MIME_PREFERRED_EXTENSION: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "video/mp4": ".mp4",
  "video/3gpp": ".3gp",
  "video/webm": ".webm",
  "video/ogg": ".ogg",
  "audio/ogg": ".ogg",
  "audio/opus": ".opus",
  "audio/mpeg": ".mp3",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/aac": ".aac",
  "audio/amr": ".amr",
  "audio/3gpp": ".3gp",
  "audio/webm": ".webm",
  "application/pdf": ".pdf",
  "text/plain": ".txt",
  "text/csv": ".csv",
  "application/zip": ".zip",
};

function normalizeMime(value: string | null | undefined): string {
  return (value ?? "").split(";")[0].trim().toLowerCase();
}

/** Find an allowed extension for a MIME type. */
export function extensionForMime(mimeType: string): string | null {
  const mime = normalizeMime(mimeType);
  if (!mime) return null;
  const preferred = MIME_PREFERRED_EXTENSION[mime];
  if (preferred && ALLOWED_MIME_TYPES[preferred]?.includes(mime)) {
    return preferred;
  }
  for (const [ext, allowed] of Object.entries(ALLOWED_MIME_TYPES)) {
    if (allowed.includes(mime)) return ext;
  }
  return null;
}

export type ResolvedInboundMediaFile =
  | { ok: true; fileName: string; mimeType: string; extension: string }
  | { ok: false; error: string };

/**
 * Decide the private attachment file name + MIME for a downloaded WhatsApp
 * media file. Strict: the MIME must be on the attachment allow-list, and the
 * resulting extension must agree with it. Pure/testable.
 */
export function resolveInboundMediaFile(params: {
  mediaType: string;
  mediaId: string;
  mimeType: string | null | undefined;
  fileName?: string | null;
}): ResolvedInboundMediaFile {
  const mime = normalizeMime(params.mimeType);
  const suppliedBase = params.fileName
    ? path.basename(params.fileName).replace(/[\\/\0]/g, "")
    : "";
  const suppliedExt = suppliedBase
    ? path.extname(suppliedBase).toLowerCase().slice(0, 16)
    : "";
  const suppliedExtAllowed =
    suppliedExt &&
    Object.prototype.hasOwnProperty.call(ALLOWED_MIME_TYPES, suppliedExt)
      ? suppliedExt
      : null;

  let mimeType = mime;
  let extension: string | null = null;
  if (mimeType) {
    // The supplied extension may be used only when it agrees with the MIME.
    if (
      suppliedExtAllowed &&
      ALLOWED_MIME_TYPES[suppliedExtAllowed].includes(mimeType)
    ) {
      extension = suppliedExtAllowed;
    } else {
      extension = extensionForMime(mimeType);
    }
    if (!extension) {
      return {
        ok: false,
        error: `Unsupported media type: ${mimeType.slice(0, 80)}`,
      };
    }
  } else if (suppliedExtAllowed) {
    extension = suppliedExtAllowed;
    mimeType = ALLOWED_MIME_TYPES[suppliedExtAllowed][0];
  } else {
    return { ok: false, error: "Media type is missing or not supported" };
  }

  const stem = suppliedBase
    ? safeDiskName(suppliedBase).replace(/\.[A-Za-z0-9]{1,10}$/, "")
    : `${params.mediaType || "media"}-${params.mediaId}`;
  const base = (stem || "media").slice(0, 180);
  let fileName = `${base}${extension}`.slice(0, 255);
  // Attachment policy is the final authority on name/MIME agreement.
  if (
    suppliedExtAllowed &&
    extension !== suppliedExtAllowed &&
    !suppliedExtAllowed.startsWith(extension)
  ) {
    fileName = safeDiskName(`${base}${extension}`).slice(0, 255);
  }
  return { ok: true, fileName, mimeType, extension };
}

export function isPermanentMediaError(error: unknown): boolean {
  if (error instanceof ServiceError) {
    return (
      error.status === 400 ||
      error.status === 413 ||
      error.status === 422
    );
  }
  return false;
}

function safeMessage(error: unknown): string {
  return (error instanceof Error ? error.message : "WhatsApp media failed")
    .slice(0, 500);
}

async function markJobFailed(
  job: typeof whatsappMediaJobs.$inferSelect,
  error: string,
): Promise<void> {
  const now = new Date();
  const safe = error.slice(0, 500);
  await db
    .update(whatsappMediaJobs)
    .set({ status: "failed", error: safe, updatedAt: now })
    .where(eq(whatsappMediaJobs.id, job.id));
  await db
    .update(whatsappMessages)
    .set({ mediaStatus: "failed", mediaError: safe, updatedAt: now })
    .where(
      and(
        eq(whatsappMessages.tenantId, job.tenantId),
        eq(whatsappMessages.connectionId, job.connectionId),
        eq(whatsappMessages.direction, "inbound"),
        eq(whatsappMessages.externalId, job.externalMessageId),
      ),
    );
  if (job.ticketId) {
    await writeAudit({
      tenantId: job.tenantId,
      actorName: "WhatsApp worker",
      action: "ticket.whatsapp_media_failed",
      entityType: "ticket",
      entityId: job.ticketId,
      details: {
        jobId: job.id,
        mediaId: job.mediaId,
        mediaType: job.mediaType,
        error: safe.slice(0, 200),
      },
    });
  }
}

export type WhatsAppMediaProcessResult = {
  ok: true;
  jobId: string;
  status: "processed" | "duplicate" | "failed";
  attachmentId: string | null;
  error?: string;
};

/**
 * Process one durable media job. Safe to call repeatedly: a completed or
 * permanently-failed job returns `duplicate`; a concurrent/stale claim is
 * guarded by the status transition.
 */
export async function processWhatsAppMediaJob(
  jobId: string,
  opts: {
    fetchImpl?: typeof fetch;
    env?: Record<string, string | undefined>;
    now?: Date;
  } = {},
): Promise<WhatsAppMediaProcessResult> {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      jobId,
    )
  ) {
    throw new ServiceError(400, "Invalid WhatsApp media job id");
  }
  const env = opts.env ?? process.env;
  const now = opts.now ?? new Date();

  const [existing] = await db
    .select()
    .from(whatsappMediaJobs)
    .where(eq(whatsappMediaJobs.id, jobId))
    .limit(1);
  if (!existing) throw new ServiceError(404, "WhatsApp media job not found");
  if (existing.status === "processed" || existing.status === "failed") {
    return {
      ok: true,
      jobId,
      status: "duplicate",
      attachmentId: existing.attachmentId,
    };
  }

  const staleBefore = new Date(now.getTime() - WHATSAPP_MEDIA_STALE_MS);
  const claimed = await db
    .update(whatsappMediaJobs)
    .set({
      status: "processing",
      attempts: sql`${whatsappMediaJobs.attempts} + 1`,
      error: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(whatsappMediaJobs.id, jobId),
        or(
          eq(whatsappMediaJobs.status, "pending"),
          and(
            eq(whatsappMediaJobs.status, "processing"),
            lt(whatsappMediaJobs.updatedAt, staleBefore),
          ),
        ),
      ),
    )
    .returning();
  if (!claimed.length) {
    const [again] = await db
      .select()
      .from(whatsappMediaJobs)
      .where(eq(whatsappMediaJobs.id, jobId))
      .limit(1);
    if (again && (again.status === "processed" || again.status === "failed")) {
      return {
        ok: true,
        jobId,
        status: "duplicate",
        attachmentId: again.attachmentId,
      };
    }
    throw new ServiceError(409, "WhatsApp media job is already processing");
  }
  const job = claimed[0];

  const permanent = async (message: string): Promise<WhatsAppMediaProcessResult> => {
    await markJobFailed(job, message);
    return {
      ok: true,
      jobId,
      status: "failed",
      attachmentId: null,
      error: message,
    };
  };

  // Terminal prerequisite checks: no tenant/connection/ticket, disabled
  // workspace, unsupported declared type, or over the size cap.
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, job.tenantId))
    .limit(1);
  if (!tenant || !isFeatureEnabled("whatsapp", tenant.settings)) {
    return permanent("WhatsApp channel is disabled for this tenant");
  }
  if (!job.ticketId) {
    return permanent("WhatsApp media job is not linked to a ticket");
  }
  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.id, job.connectionId),
        eq(channelConnections.tenantId, job.tenantId),
        eq(channelConnections.type, "whatsapp"),
      ),
    )
    .limit(1);
  if (!connection) {
    return permanent("WhatsApp connection not found");
  }

  let accessToken: string | null = null;
  if (connection.secret) {
    try {
      accessToken = decryptSecret(connection.secret, env);
    } catch {
      return permanent(
        "WhatsApp connection credentials could not be decrypted; check APP_ENCRYPTION_KEY",
      );
    }
  }
  const config = resolveWhatsAppConfig(
    {
      address: connection.address,
      config: (connection.config ?? {}) as Record<string, unknown>,
      secret: accessToken,
    },
    env,
  );
  if (!config) {
    return permanent(
      "WhatsApp connection is missing its phone number id or access token",
    );
  }

  const maxBytes = Math.min(
    whatsappMaxMediaBytes(env),
    maxAttachmentBytes(env),
  );

  let resolvedFile: ResolvedInboundMediaFile | null = null;
  const failTransient = async (error: unknown): Promise<never> => {
    const message = safeMessage(error);
    await db
      .update(whatsappMediaJobs)
      .set({ status: "pending", error: message, updatedAt: new Date() })
      .where(eq(whatsappMediaJobs.id, job.id));
    await db
      .update(whatsappMessages)
      .set({
        mediaStatus: "pending",
        mediaError: message,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(whatsappMessages.tenantId, job.tenantId),
          eq(whatsappMessages.connectionId, job.connectionId),
          eq(whatsappMessages.direction, "inbound"),
          eq(whatsappMessages.externalId, job.externalMessageId),
        ),
      );
    throw new ServiceError(
      502,
      `WhatsApp media processing failed: ${message.slice(0, 200)}`,
    );
  };

  try {
    const info = await getWhatsAppMediaInfo(config, job.mediaId, {
      env,
      fetchImpl: opts.fetchImpl,
    });
    if (!isAllowedWhatsAppMediaUrl(info.url, env)) {
      return await permanent("WhatsApp media URL is not on an allowed host");
    }
    const declaredMime = normalizeMime(info.mimeType ?? job.mimeType);
    const declaredSize = info.fileSize;
    if (declaredSize !== null && declaredSize > maxBytes) {
      return await permanent(
        `Media is larger than the ${Math.max(1, Math.round(maxBytes / (1024 * 1024)))} MB limit`,
      );
    }
    resolvedFile = resolveInboundMediaFile({
      mediaType: job.mediaType,
      mediaId: job.mediaId,
      mimeType: declaredMime,
      fileName: job.fileName,
    });
    if (!resolvedFile.ok) {
      return await permanent(resolvedFile.error);
    }

    const downloaded = await downloadWhatsAppMedia(config, info.url, {
      env,
      fetchImpl: opts.fetchImpl,
      maxBytes,
    });
    if (downloaded.data.length === 0) {
      return await permanent("WhatsApp media file is empty");
    }
    const expectedHash = (info.sha256 ?? "").toLowerCase();
    if (/^[0-9a-f]{64}$/.test(expectedHash) && expectedHash !== downloaded.sha256) {
      return await permanent("WhatsApp media checksum did not match");
    }
    // Cross-check the actual response type when it is meaningful.
    const responseMime = normalizeMime(downloaded.contentType);
    if (
      responseMime &&
      responseMime !== "application/octet-stream" &&
      responseMime !== resolvedFile.mimeType
    ) {
      const alt = resolveInboundMediaFile({
        mediaType: job.mediaType,
        mediaId: job.mediaId,
        mimeType: responseMime,
        fileName: job.fileName,
      });
      if (!alt.ok) {
        return await permanent(
          `Media type mismatch (declared ${resolvedFile.mimeType}, served ${responseMime})`,
        );
      }
      resolvedFile = alt;
    }

    const decision = decideUpload({
      fileName: resolvedFile.fileName,
      sizeBytes: downloaded.data.length,
      mimeType: resolvedFile.mimeType,
      maxBytes,
    });
    if (!decision.ok) {
      return await permanent(decision.error);
    }

    const attachment = await createInboundWhatsAppAttachment({
      tenantId: job.tenantId,
      ticketId: job.ticketId,
      messageId: job.messageId,
      fileName: resolvedFile.fileName,
      mimeType: resolvedFile.mimeType,
      data: downloaded.data,
      connectionId: job.connectionId,
      mediaId: job.mediaId,
      externalMessageId: job.externalMessageId,
    });

    const finishedAt = new Date();
    await db
      .update(whatsappMediaJobs)
      .set({
        status: "processed",
        error: null,
        attachmentId: attachment.id,
        fileSize: downloaded.data.length,
        mimeType: resolvedFile.mimeType,
        fileName: resolvedFile.fileName,
        processedAt: finishedAt,
        updatedAt: finishedAt,
      })
      .where(eq(whatsappMediaJobs.id, job.id));

    const waUpdate: Partial<typeof whatsappMessages.$inferInsert> = {
      mediaAttachmentId: attachment.id,
      mediaStatus: "stored",
      mediaError: null,
      updatedAt: finishedAt,
    };
    if (job.messageId) waUpdate.messageId = job.messageId;
    await db
      .update(whatsappMessages)
      .set(waUpdate)
      .where(
        and(
          eq(whatsappMessages.tenantId, job.tenantId),
          eq(whatsappMessages.connectionId, job.connectionId),
          eq(whatsappMessages.direction, "inbound"),
          eq(whatsappMessages.externalId, job.externalMessageId),
        ),
      );
    await writeAudit({
      tenantId: job.tenantId,
      actorName: "WhatsApp worker",
      action: "ticket.whatsapp_media_saved",
      entityType: "ticket",
      entityId: job.ticketId,
      details: {
        jobId: job.id,
        attachmentId: attachment.id,
        mediaId: job.mediaId,
        mediaType: job.mediaType,
        fileName: resolvedFile.fileName,
        sizeBytes: downloaded.data.length,
      },
    });

    return {
      ok: true,
      jobId,
      status: "processed",
      attachmentId: attachment.id,
    };
  } catch (error) {
    if (error instanceof ServiceError) {
      if (error.status === 503) {
        // Scanner unavailable: transient, retry with the worker.
        return failTransient(error);
      }
      if (error.status === 400 || error.status === 413 || error.status === 422) {
        return permanent(error.message);
      }
    }
    return failTransient(error);
  }
}
