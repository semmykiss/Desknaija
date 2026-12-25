import { NextResponse } from "next/server";
import { guardPermission, errorResponse, forbidden } from "@/lib/authz/http";
import { authorizeTicket } from "@/lib/authz/tickets";
import {
  getAttachment,
  softDeleteAttachment,
  readStoredFile,
} from "@/lib/services/attachments";

/**
 * Download an attachment. Requires ticket visibility; the file must be
 * scan-clean and not soft-deleted.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;

  try {
    const row = await getAttachment(guard.actor.tenantId, id);
    if (!row || row.isDeleted)
      return NextResponse.json(
        { error: "Attachment not found" },
        { status: 404 },
      );

    // Visibility is enforced through the parent ticket (404 when invisible).
    await authorizeTicket(guard.actor, row.ticketId, "ticket.view");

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
  } catch (e) {
    return errorResponse(e);
  }
}

/**
 * Soft-delete an attachment: the uploader, or anyone who can update the parent
 * ticket. The ledger row is kept for audit.
 */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  const { id } = await params;

  try {
    const row = await getAttachment(actor.tenantId, id);
    if (!row || row.isDeleted)
      return NextResponse.json(
        { error: "Attachment not found" },
        { status: 404 },
      );

    await authorizeTicket(actor, row.ticketId, "ticket.view");
    if (row.uploaderId !== actor.userId) {
      try {
        await authorizeTicket(actor, row.ticketId, "ticket.update");
      } catch {
        return forbidden(
          "Only the uploader or a ticket manager can remove an attachment",
        );
      }
    }

    await softDeleteAttachment(actor, row);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
