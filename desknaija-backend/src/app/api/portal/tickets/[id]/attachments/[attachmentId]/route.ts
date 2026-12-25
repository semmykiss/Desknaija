import { NextResponse } from "next/server";
import {
  getTicketAttachment,
  readStoredFile,
  softDeletePortalAttachment,
} from "@/lib/services/attachments";
import {
  findPortalTicketByToken,
  portalTokenFromRequest,
  visibleMessageIds,
} from "@/lib/portal-access";
import { isAttachmentVisibleToCustomer, isUuid } from "@/lib/portal-shared";

type Params = { params: Promise<{ id: string; attachmentId: string }> };

/** Download a customer-visible attachment (token-gated). */
export async function GET(req: Request, { params }: Params) {
  const { id, attachmentId } = await params;
  const access = await findPortalTicketByToken(id, portalTokenFromRequest(req));
  if (!access)
    return NextResponse.json({ error: "Ticket not found." }, { status: 404 });
  if (!access.attachmentsEnabled) {
    return NextResponse.json(
      { error: "Attachments are disabled for this workspace." },
      { status: 404 },
    );
  }
  if (!isUuid(attachmentId))
    return NextResponse.json(
      { error: "Attachment not found." },
      { status: 404 },
    );

  const row = await getTicketAttachment(
    access.tenant.id,
    access.ticket.id,
    attachmentId,
  );
  if (!row || row.isDeleted)
    return NextResponse.json(
      { error: "Attachment not found." },
      { status: 404 },
    );

  const visibleIds = await visibleMessageIds(
    access.tenant.id,
    access.ticket.id,
  );
  if (!isAttachmentVisibleToCustomer(row, visibleIds)) {
    return NextResponse.json(
      { error: "Attachment not found." },
      { status: 404 },
    );
  }
  if (row.scanStatus !== "clean") {
    return NextResponse.json(
      { error: "This file is not available for download" },
      { status: 403 },
    );
  }
  const data = await readStoredFile(row.storageKey);
  if (!data)
    return NextResponse.json(
      { error: "File is missing from storage" },
      { status: 404 },
    );

  return new NextResponse(new Uint8Array(data), {
    status: 200,
    headers: {
      "Content-Type": row.mimeType || "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(row.fileName)}`,
      "Content-Length": String(data.length),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}

/** Remove a file the customer uploaded through the portal (soft delete + audit). */
export async function DELETE(req: Request, { params }: Params) {
  const { id, attachmentId } = await params;
  const access = await findPortalTicketByToken(id, portalTokenFromRequest(req));
  if (!access)
    return NextResponse.json({ error: "Ticket not found." }, { status: 404 });
  if (!access.attachmentsEnabled) {
    return NextResponse.json(
      { error: "Attachments are disabled for this workspace." },
      { status: 404 },
    );
  }
  if (!isUuid(attachmentId))
    return NextResponse.json(
      { error: "Attachment not found." },
      { status: 404 },
    );

  const row = await getTicketAttachment(
    access.tenant.id,
    access.ticket.id,
    attachmentId,
  );
  if (!row || row.isDeleted)
    return NextResponse.json(
      { error: "Attachment not found." },
      { status: 404 },
    );
  if (row.uploaderId !== null) {
    return NextResponse.json(
      { error: "You can only remove files you uploaded." },
      { status: 403 },
    );
  }
  await softDeletePortalAttachment({
    tenantId: access.tenant.id,
    ticketId: access.ticket.id,
    attachment: row,
    actorName: access.customerName ?? "Customer",
  });
  return NextResponse.json({ ok: true });
}
