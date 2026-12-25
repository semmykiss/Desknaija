import { NextResponse } from "next/server";
import { ServiceError } from "@/lib/services/errors";
import {
  createPortalAttachment,
  decideUpload,
  listTicketAttachments,
  maxAttachmentBytes,
} from "@/lib/services/attachments";
import {
  findPortalTicketByToken,
  isVisibleTicketMessage,
  portalTokenFromRequest,
  visibleMessageIds,
} from "@/lib/portal-access";
import { isAttachmentVisibleToCustomer } from "@/lib/portal-shared";
import { checkPortalRateLimit } from "@/lib/rate-limit";

const MAX_FILES = 5;

function publicShape(row: {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  scanStatus: string;
  messageId: string | null;
  createdAt: Date | string;
}) {
  return {
    id: row.id,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    scanStatus: row.scanStatus,
    messageId: row.messageId,
    createdAt: row.createdAt,
  };
}

/** List attachments the customer is allowed to see on this ticket. Token-gated. */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const token = portalTokenFromRequest(req);
  const access = await findPortalTicketByToken(id, token);
  if (!access)
    return NextResponse.json({ error: "Ticket not found." }, { status: 404 });
  if (!access.attachmentsEnabled) {
    return NextResponse.json(
      { error: "Attachments are disabled for this workspace." },
      { status: 404 },
    );
  }

  const [rows, visibleIds] = await Promise.all([
    listTicketAttachments(access.tenant.id, access.ticket.id),
    visibleMessageIds(access.tenant.id, access.ticket.id),
  ]);
  const visible = rows.filter((r) =>
    isAttachmentVisibleToCustomer(r, visibleIds),
  );
  return NextResponse.json({ attachments: visible.map(publicShape) });
}

/** Upload customer attachments (multipart, fields `file`/`files`, optional `messageId`/`token`). */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const limited = checkPortalRateLimit(req, "portal_attachments", {
    limit: 90,
    envVar: "PORTAL_RATE_LIMIT_ATTACHMENTS",
  });
  if (!limited.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      {
        status: 429,
        headers: { "Retry-After": String(limited.retryAfterSeconds) },
      },
    );
  }

  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.includes("multipart/form-data")) {
    return NextResponse.json(
      { error: "Upload multipart/form-data with a `file` field" },
      { status: 400 },
    );
  }
  const form = await req.formData().catch(() => null);
  if (!form)
    return NextResponse.json(
      { error: "Upload multipart/form-data with a `file` field" },
      { status: 400 },
    );

  const formToken = form.get("token");
  const token = portalTokenFromRequest(
    req,
    typeof formToken === "string" ? formToken : null,
  );
  const access = await findPortalTicketByToken(id, token);
  if (!access)
    return NextResponse.json({ error: "Ticket not found." }, { status: 404 });
  if (!access.attachmentsEnabled) {
    return NextResponse.json(
      { error: "Attachments are disabled for this workspace." },
      { status: 404 },
    );
  }

  const files = [
    ...form.getAll("file"),
    ...form.getAll("files"),
    ...form.getAll("attachments"),
  ].filter((f): f is File => f instanceof File);
  if (files.length === 0)
    return NextResponse.json({ error: "No file provided" }, { status: 400 });
  if (files.length > MAX_FILES) {
    return NextResponse.json(
      { error: `You can attach up to ${MAX_FILES} files at once.` },
      { status: 400 },
    );
  }

  const messageRaw = form.get("messageId");
  let messageId: string | null = null;
  if (typeof messageRaw === "string" && messageRaw.trim()) {
    const ok = await isVisibleTicketMessage(
      access.tenant.id,
      access.ticket.id,
      messageRaw.trim(),
    );
    if (!ok)
      return NextResponse.json({ error: "Reply not found." }, { status: 400 });
    messageId = messageRaw.trim();
  }

  // Validate all files before storing any so a bad file never leaves partial uploads.
  const prepared: Array<{ fileName: string; mimeType: string; data: Buffer }> =
    [];
  const maxBytes = maxAttachmentBytes();
  for (const file of files) {
    const data = Buffer.from(await file.arrayBuffer());
    const decision = decideUpload({
      fileName: file.name,
      sizeBytes: data.length,
      mimeType: file.type,
      maxBytes,
    });
    if (!decision.ok)
      return NextResponse.json(
        { error: decision.error },
        { status: decision.status },
      );
    prepared.push({ fileName: file.name, mimeType: file.type, data });
  }

  try {
    const created = [];
    for (const item of prepared) {
      const attachment = await createPortalAttachment({
        tenantId: access.tenant.id,
        ticketId: access.ticket.id,
        messageId,
        uploaderName: access.customerName ?? "Customer",
        fileName: item.fileName,
        mimeType: item.mimeType,
        data: item.data,
      });
      created.push(attachment);
    }
    return NextResponse.json(
      {
        attachment: publicShape(created[0]),
        attachments: created.map(publicShape),
      },
      { status: 201 },
    );
  } catch (err) {
    if (err instanceof ServiceError)
      return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("Portal attachment upload error", err);
    return NextResponse.json(
      { error: "Could not upload file. Try again." },
      { status: 500 },
    );
  }
}
