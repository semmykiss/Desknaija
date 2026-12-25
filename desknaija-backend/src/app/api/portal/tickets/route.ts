import { NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { customers, messages, services } from "@/lib/db/schema";
import { createTicket } from "@/lib/services/tickets";
import { validateTicketFields } from "@/lib/services/ticket-fields";
import {
  createPortalAttachment,
  decideUpload,
  maxAttachmentBytes,
} from "@/lib/services/attachments";
import { getDefaultDepartment } from "@/lib/services/rbac";
import { ServiceError } from "@/lib/services/errors";
import { isFeatureEnabled } from "@/lib/features";
import { resolvePortalTenantForRequest } from "@/lib/portal";
import { checkPortalRateLimit } from "@/lib/rate-limit";

const schema = z.object({
  name: z.string().trim().min(2).max(200),
  email: z.string().trim().email().max(320),
  subject: z.string().trim().min(2).max(300),
  body: z.string().trim().min(1).max(20000),
  category: z.enum(["question", "incident", "problem", "feature"]).optional(),
  /** catalogue ticket type slug (when customFields is enabled). */
  type: z.string().trim().min(1).max(60).optional(),
  /** catalogue service the request is for. */
  serviceId: z.string().uuid().optional(),
  /** Multi-tenant portal reference (slug or UUID); headers/query/cookie also work. */
  tenant: z.string().trim().min(1).max(100).optional(),
  customFields: z.record(z.unknown()).optional(),
});

const MAX_FILES = 5;

type PreparedFile = { fileName: string; mimeType: string; data: Buffer };

export async function POST(req: Request) {
  const contentType = req.headers.get("content-type") ?? "";
  const isMultipart = contentType.includes("multipart/form-data");
  let rawFields: Record<string, unknown>;
  let rawFiles: File[] = [];

  if (isMultipart) {
    const form = await req.formData().catch(() => null);
    if (!form)
      return NextResponse.json(
        { error: "Please check your details." },
        { status: 400 },
      );
    const text = (key: string) => {
      const value = form.get(key);
      return typeof value === "string" && value.trim() !== ""
        ? value
        : undefined;
    };
    let customFields: unknown;
    const customRaw = text("customFields");
    if (customRaw) {
      try {
        customFields = JSON.parse(customRaw);
      } catch {
        return NextResponse.json(
          { error: "Invalid custom fields." },
          { status: 400 },
        );
      }
    }
    rawFields = {
      name: text("name"),
      email: text("email"),
      subject: text("subject"),
      body: text("body"),
      category: text("category"),
      type: text("type"),
      serviceId: text("serviceId"),
      tenant: text("tenant"),
      customFields,
    };
    rawFiles = [
      ...form.getAll("attachments"),
      ...form.getAll("files"),
      ...form.getAll("file"),
    ].filter((f): f is File => f instanceof File && f.size > 0);
  } else {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json(
        { error: "Please check your details." },
        { status: 400 },
      );
    }
    rawFields = body as Record<string, unknown>;
  }

  const parsed = schema.safeParse(rawFields);
  if (!parsed.success)
    return NextResponse.json(
      { error: "Please check your details." },
      { status: 400 },
    );
  const {
    name,
    email,
    subject,
    body,
    category,
    type,
    serviceId,
    tenant: bodyTenant,
    customFields,
  } = parsed.data;

  const limited = checkPortalRateLimit(req, "portal_tickets", {
    limit: 60,
    envVar: "PORTAL_RATE_LIMIT_TICKETS",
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

  if (rawFiles.length > MAX_FILES) {
    return NextResponse.json(
      { error: `You can attach up to ${MAX_FILES} files at once.` },
      { status: 400 },
    );
  }

  try {
    const tenant = await resolvePortalTenantForRequest(req, { bodyTenant });
    if (!tenant)
      return NextResponse.json(
        { error: "Workspace not found." },
        { status: 404 },
      );

    // Attachments: gate on the module flag and validate every file up front so a
    // bad file never leaves a half-created ticket behind.
    const preparedFiles: PreparedFile[] = [];
    if (rawFiles.length > 0) {
      if (!isFeatureEnabled("attachments", tenant.settings)) {
        return NextResponse.json(
          { error: "Attachments are not enabled for this workspace." },
          { status: 400 },
        );
      }
      const maxBytes = maxAttachmentBytes();
      for (const file of rawFiles) {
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
        preparedFiles.push({ fileName: file.name, mimeType: file.type, data });
      }
    }

    // validate the service against this tenant; its department owns
    // any ticket filed for it.
    let serviceDepartmentId: string | null = null;
    if (serviceId) {
      const [service] = await db
        .select({ id: services.id, departmentId: services.departmentId })
        .from(services)
        .where(
          and(
            eq(services.id, serviceId),
            eq(services.tenantId, tenant.id),
            eq(services.isActive, true),
          ),
        )
        .limit(1);
      if (!service)
        return NextResponse.json(
          { error: "Service not found." },
          { status: 400 },
        );
      serviceDepartmentId = service.departmentId ?? null;
    }

    // ticket types + custom fields are gated by the customFields flag.
    let typeSlug = type ?? category ?? "question";
    let storedCustomFields: Record<string, unknown> = {};
    if (isFeatureEnabled("customFields", tenant.settings)) {
      const departmentId =
        serviceDepartmentId ??
        (await getDefaultDepartment(tenant.id))?.id ??
        null;
      const validated = await validateTicketFields({
        tenantId: tenant.id,
        departmentId,
        type: typeSlug,
        customFields: customFields ?? {},
        checkType: true,
      });
      if (!validated.ok)
        return NextResponse.json({ error: validated.error }, { status: 400 });
      typeSlug = validated.typeSlug ?? typeSlug;
      storedCustomFields = validated.values;
    } else {
      if (!["question", "incident", "problem", "feature"].includes(typeSlug)) {
        return NextResponse.json(
          { error: "Unknown or inactive ticket type" },
          { status: 400 },
        );
      }
      if (customFields && Object.keys(customFields).length > 0) {
        return NextResponse.json(
          { error: "Custom fields are not enabled for this workspace." },
          { status: 400 },
        );
      }
    }

    const normalizedEmail = email.toLowerCase();
    let [customer] = await db
      .select()
      .from(customers)
      .where(
        and(
          eq(customers.tenantId, tenant.id),
          eq(customers.email, normalizedEmail),
        ),
      )
      .limit(1);

    if (!customer) {
      [customer] = await db
        .insert(customers)
        .values({ tenantId: tenant.id, name, email: normalizedEmail })
        .returning();
    }

    const created = await createTicket({
      tenantId: tenant.id,
      subject,
      body,
      customerId: customer.id,
      channel: "portal",
      type: typeSlug,
      authorName: name,
      serviceId: serviceId ?? null,
      departmentId: serviceDepartmentId,
      customFields: storedCustomFields,
      source: "portal",
    });

    const uploadedIds: Array<{
      id: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
    }> = [];
    const attachmentErrors: string[] = [];
    if (preparedFiles.length > 0) {
      const [initialMessage] = await db
        .select({ id: messages.id })
        .from(messages)
        .where(
          and(
            eq(messages.ticketId, created.id),
            eq(messages.tenantId, tenant.id),
            eq(messages.isInternal, false),
          ),
        )
        .orderBy(asc(messages.createdAt))
        .limit(1);
      for (const file of preparedFiles) {
        try {
          const attachment = await createPortalAttachment({
            tenantId: tenant.id,
            ticketId: created.id,
            messageId: initialMessage?.id ?? null,
            uploaderName: name,
            fileName: file.fileName,
            mimeType: file.mimeType,
            data: file.data,
          });
          uploadedIds.push({
            id: attachment.id,
            fileName: attachment.fileName,
            mimeType: attachment.mimeType,
            sizeBytes: attachment.sizeBytes,
          });
        } catch (err) {
          if (err instanceof ServiceError)
            attachmentErrors.push(`${file.fileName}: ${err.message}`);
          else throw err;
        }
      }
    }

    return NextResponse.json(
      {
        ticket: created,
        trackingUrl: `/portal/tickets/${created.id}?token=${created.portalToken}`,
        portal: { slug: tenant.slug, name: tenant.name },
        attachments: uploadedIds,
        ...(attachmentErrors.length ? { attachmentErrors } : {}),
      },
      { status: 201 },
    );
  } catch (err) {
    if (err instanceof ServiceError)
      return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("Portal ticket error", err);
    return NextResponse.json(
      { error: "Could not submit request. Try again." },
      { status: 500 },
    );
  }
}
