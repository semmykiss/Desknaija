import { NextResponse } from "next/server";
import { z } from "zod";
import { addCustomerMessage } from "@/lib/services/tickets";
import {
  createPortalAttachment,
  decideUpload,
  maxAttachmentBytes,
} from "@/lib/services/attachments";
import { ServiceError } from "@/lib/services/errors";
import {
  findPortalTicketByToken,
  portalTokenFromRequest,
} from "@/lib/portal-access";
import { checkPortalRateLimit } from "@/lib/rate-limit";

const schema = z.object({
  token: z.string().min(10),
  body: z.string().trim().min(1).max(5000),
  tenant: z.string().trim().min(1).max(100).optional(),
});

const MAX_FILES = 5;

const limitedResponse = (retryAfterSeconds: number) =>
  NextResponse.json(
    { error: "Too many requests. Please try again shortly." },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
  );

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const limited = checkPortalRateLimit(req, "portal_reply", {
    limit: 120,
    envVar: "PORTAL_RATE_LIMIT_REPLY",
  });
  if (!limited.allowed) return limitedResponse(limited.retryAfterSeconds);

  const contentType = req.headers.get("content-type") ?? "";
  const isMultipart = contentType.includes("multipart/form-data");
  let token = "";
  let body = "";
  let files: File[] = [];

  if (isMultipart) {
    const form = await req.formData().catch(() => null);
    if (!form)
      return NextResponse.json(
        { error: "Please write a message." },
        { status: 400 },
      );
    const tokenField = form.get("token");
    token =
      portalTokenFromRequest(
        req,
        typeof tokenField === "string" ? tokenField : null,
      ) ?? "";
    const bodyField = form.get("body");
    body = typeof bodyField === "string" ? bodyField.trim() : "";
    files = [
      ...form.getAll("attachments"),
      ...form.getAll("files"),
      ...form.getAll("file"),
    ].filter((f): f is File => f instanceof File && f.size > 0);
    const check = schema.safeParse({ token, body });
    if (!check.success)
      return NextResponse.json(
        { error: "Please write a message." },
        { status: 400 },
      );
  } else {
    const parsed = schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success)
      return NextResponse.json(
        { error: "Please write a message." },
        { status: 400 },
      );
    token = parsed.data.token;
    body = parsed.data.body;
  }

  const access = await findPortalTicketByToken(id, token);
  if (!access)
    return NextResponse.json({ error: "Ticket not found." }, { status: 404 });

  const prepared: Array<{ fileName: string; mimeType: string; data: Buffer }> =
    [];
  if (files.length > 0) {
    if (!access.attachmentsEnabled) {
      return NextResponse.json(
        { error: "Attachments are not enabled for this workspace." },
        { status: 400 },
      );
    }
    if (files.length > MAX_FILES) {
      return NextResponse.json(
        { error: `You can attach up to ${MAX_FILES} files at once.` },
        { status: 400 },
      );
    }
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
  }

  try {
    const message = await addCustomerMessage({
      tenantId: access.tenant.id,
      ticketId: access.ticket.id,
      body,
      authorName: access.customerName ?? undefined,
    });

    const attachments: Array<{
      id: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      messageId: string | null;
      createdAt: string | Date;
    }> = [];
    const attachmentErrors: string[] = [];
    for (const item of prepared) {
      try {
        const attachment = await createPortalAttachment({
          tenantId: access.tenant.id,
          ticketId: access.ticket.id,
          messageId: message.id,
          uploaderName: access.customerName ?? "Customer",
          fileName: item.fileName,
          mimeType: item.mimeType,
          data: item.data,
        });
        attachments.push({
          id: attachment.id,
          fileName: attachment.fileName,
          mimeType: attachment.mimeType,
          sizeBytes: attachment.sizeBytes,
          messageId: attachment.messageId,
          createdAt: attachment.createdAt,
        });
      } catch (err) {
        if (err instanceof ServiceError)
          attachmentErrors.push(`${item.fileName}: ${err.message}`);
        else throw err;
      }
    }

    return NextResponse.json(
      {
        message,
        attachments,
        ...(attachmentErrors.length ? { attachmentErrors } : {}),
      },
      { status: 201 },
    );
  } catch (err) {
    if (err instanceof ServiceError)
      return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json(
      { error: "Could not send your reply." },
      { status: 400 },
    );
  }
}
