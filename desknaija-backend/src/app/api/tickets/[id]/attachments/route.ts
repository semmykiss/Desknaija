import { NextResponse } from "next/server";
import { guardPermission, errorResponse, forbidden } from "@/lib/authz/http";
import { canAccessTicket } from "@/lib/authz/policy";
import type { PermissionCode } from "@/lib/authz/permissions";
import { authorizeTicket } from "@/lib/authz/tickets";
import {
  createAttachment,
  listTicketAttachments,
} from "@/lib/services/attachments";
import { isFeatureEnabled } from "@/lib/features";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

async function tenantAllowsAttachments(tenantId: string): Promise<boolean> {
  const [tenant] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  return isFeatureEnabled("attachments", tenant?.settings);
}

/** List a ticket's attachments (visible-ticket holders only). */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    await authorizeTicket(guard.actor, id, "ticket.view");
    if (!(await tenantAllowsAttachments(guard.actor.tenantId))) {
      return NextResponse.json(
        { error: "Attachments are disabled for this workspace" },
        { status: 404 },
      );
    }
    const rows = await listTicketAttachments(guard.actor.tenantId, id);
    return NextResponse.json({
      attachments: rows.map((r) => ({
        id: r.id,
        fileName: r.fileName,
        mimeType: r.mimeType,
        sizeBytes: r.sizeBytes,
        scanStatus: r.scanStatus,
        uploaderId: r.uploaderId,
        messageId: r.messageId ?? null,
        createdAt: r.createdAt,
      })),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

/**
 * Upload an attachment (multipart/form-data, field `file`).
 * Requires ticket visibility plus the right to act on it (reply / note / update).
 * The file is virus-scanned before it is announced; infected or unscannable
 * files fail closed.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  const { id } = await params;

  try {
    const target = await authorizeTicket(actor, id, "ticket.view");
    if (!(await tenantAllowsAttachments(actor.tenantId))) {
      return NextResponse.json(
        { error: "Attachments are disabled for this workspace" },
        { status: 404 },
      );
    }
    const canUpload = (
      ["ticket.reply", "ticket.note", "ticket.update"] as PermissionCode[]
    ).some((p) => canAccessTicket(actor, target, target.isRestricted, p));
    if (!canUpload) return forbidden("You cannot attach files to this ticket");

    const contentType = req.headers.get("content-type") ?? "";
    if (!contentType.includes("multipart/form-data")) {
      return NextResponse.json(
        { error: "Upload multipart/form-data with a `file` field" },
        { status: 400 },
      );
    }

    const formData = await req.formData().catch(() => null);
    const file = formData?.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    }

    const data = Buffer.from(await file.arrayBuffer());
    const attachment = await createAttachment({
      actor,
      ticketId: id,
      fileName: file.name,
      mimeType: file.type,
      data,
    });
    return NextResponse.json(
      {
        attachment: {
          id: attachment.id,
          fileName: attachment.fileName,
          mimeType: attachment.mimeType,
          sizeBytes: attachment.sizeBytes,
          scanStatus: attachment.scanStatus,
          createdAt: attachment.createdAt,
        },
      },
      { status: 201 },
    );
  } catch (e) {
    return errorResponse(e);
  }
}
