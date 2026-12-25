/**
 * Public web forms: builder CRUD + public submission intake.
 *
 * A form has a stable slug (unique per tenant), a validated field schema and
 * settings (success message, default priority/type, optional department).
 * Public submissions create/update the customer contact and open a ticket
 * through the shared `createTicket` pipeline.
 */
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  webForms,
  customers,
  departments,
  ticketTypes,
  tenants,
  type WebForm,
  type WebFormField,
  type WebFormSettings,
} from "@/lib/db/schema";
import { ServiceError } from "./errors";
import { writeAudit } from "@/lib/audit";
import { createTicket } from "./tickets";
import { getSettings } from "@/lib/settings";

export const WEB_FORM_FIELD_TYPES = [
  "text",
  "email",
  "tel",
  "textarea",
  "select",
  "checkbox",
] as const;
export const MAX_WEB_FORM_FIELDS = 30;

export function slugifyForm(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

function cleanText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** Validate and normalise the field schema submitted by the builder. */
export function validateFormFields(raw: unknown): WebFormField[] {
  if (!Array.isArray(raw)) throw new ServiceError(400, "Fields must be a list");
  if (raw.length === 0) throw new ServiceError(400, "Add at least one field");
  if (raw.length > MAX_WEB_FORM_FIELDS)
    throw new ServiceError(
      400,
      `A form can have at most ${MAX_WEB_FORM_FIELDS} fields`,
    );
  const seen = new Set<string>();
  const out: WebFormField[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== "object")
      throw new ServiceError(400, `Field ${i + 1} must be an object`);
    const r = item as Record<string, unknown>;
    const label = cleanText(r.label, 120);
    if (!label) throw new ServiceError(400, `Field ${i + 1} needs a label`);
    // Explicit key wins; otherwise derive a stable slug from the label.
    let key = cleanText(r.key, 60)
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/^_+|_+$/g, "");
    if (!key) {
      key = label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 60);
    }
    if (!key) key = `field_${i + 1}`;
    if (seen.has(key))
      throw new ServiceError(400, `Duplicate field key "${key}"`);
    seen.add(key);
    const type = cleanText(r.type, 20) as WebFormField["type"];
    if (!(WEB_FORM_FIELD_TYPES as readonly string[]).includes(type)) {
      throw new ServiceError(400, `Field "${label}" has an unsupported type`);
    }
    const field: WebFormField = { key, label, type };
    if (r.required === true) field.required = true;
    const placeholder = cleanText(r.placeholder, 160);
    if (placeholder) field.placeholder = placeholder;
    const helpText = cleanText(r.helpText, 300);
    if (helpText) field.helpText = helpText;
    if (type === "select") {
      const options = Array.isArray(r.options)
        ? r.options.map((o) => cleanText(o, 120)).filter(Boolean)
        : [];
      if (options.length === 0)
        throw new ServiceError(
          400,
          `Select field "${label}" needs at least one option`,
        );
      if (options.length > 50)
        throw new ServiceError(
          400,
          `Select field "${label}" has too many options`,
        );
      field.options = [...new Set(options)];
    }
    out.push(field);
  }
  return out;
}

export function validateFormSettings(raw: unknown): WebFormSettings {
  const r =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: WebFormSettings = {};
  const title = cleanText(r.title, 160);
  if (title) out.title = title;
  const description = cleanText(r.description, 2000);
  if (description) out.description = description;
  const submitLabel = cleanText(r.submitLabel, 80);
  if (submitLabel) out.submitLabel = submitLabel;
  const successMessage = cleanText(r.successMessage, 500);
  if (successMessage) out.successMessage = successMessage;
  if (
    r.defaultPriority !== undefined &&
    r.defaultPriority !== null &&
    r.defaultPriority !== ""
  ) {
    const p = String(r.defaultPriority);
    if (!["low", "medium", "high", "urgent"].includes(p))
      throw new ServiceError(400, "Invalid default priority");
    out.defaultPriority = p as WebFormSettings["defaultPriority"];
  }
  const defaultType = cleanText(r.defaultType, 60);
  if (defaultType) out.defaultType = defaultType;
  const dept = cleanText(r.defaultDepartmentId, 64);
  if (dept) out.defaultDepartmentId = dept;
  if (Array.isArray(r.tags)) {
    const tags = [
      ...new Set(r.tags.map((t) => cleanText(t, 50)).filter(Boolean)),
    ].slice(0, 20);
    if (tags.length) out.tags = tags;
  }
  const redirect = cleanText(r.redirectUrl, 500);
  if (redirect) {
    if (!/^https?:\/\//i.test(redirect) && !redirect.startsWith("/")) {
      throw new ServiceError(
        400,
        "Redirect URL must start with http(s):// or /",
      );
    }
    out.redirectUrl = redirect;
  }
  return out;
}

export type WebFormInput = {
  name?: string;
  slug?: string;
  description?: string | null;
  fields?: unknown;
  settings?: unknown;
  isActive?: boolean;
};

async function uniqueSlug(
  tenantId: string,
  base: string,
  excludeId?: string,
): Promise<string> {
  const root = slugifyForm(base) || "form";
  let candidate = root;
  let n = 2;
  for (;;) {
    const rows = await db
      .select({ id: webForms.id })
      .from(webForms)
      .where(
        and(eq(webForms.tenantId, tenantId), eq(webForms.slug, candidate)),
      );
    if (!rows.some((r) => r.id !== excludeId)) return candidate;
    candidate = `${root}-${n++}`;
  }
}

export async function listWebForms(tenantId: string): Promise<WebForm[]> {
  return db
    .select()
    .from(webForms)
    .where(eq(webForms.tenantId, tenantId))
    .orderBy(asc(webForms.createdAt));
}

export async function getWebForm(
  tenantId: string,
  id: string,
): Promise<WebForm | null> {
  const [row] = await db
    .select()
    .from(webForms)
    .where(and(eq(webForms.id, id), eq(webForms.tenantId, tenantId)))
    .limit(1);
  return row ?? null;
}

export async function createWebForm(
  tenantId: string,
  actor: { userId: string; name: string },
  input: WebFormInput,
): Promise<WebForm> {
  const name = cleanText(input.name, 150);
  if (name.length < 2)
    throw new ServiceError(400, "Form name must be at least 2 characters");
  const fields = validateFormFields(input.fields ?? []);
  const settings = validateFormSettings(input.settings ?? {});
  const base = cleanText(input.slug, 120) || name;
  const slug = await uniqueSlug(tenantId, base);
  const description =
    typeof input.description === "string"
      ? input.description.trim().slice(0, 500) || null
      : null;
  const [created] = await db
    .insert(webForms)
    .values({
      tenantId,
      name,
      slug,
      description,
      fields,
      settings,
      isActive: input.isActive ?? true,
      createdBy: actor.userId,
    })
    .returning();
  await writeAudit({
    tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "web_form.created",
    entityType: "web_form",
    entityId: created.id,
    details: { name, slug },
  });
  return created;
}

export async function updateWebForm(
  tenantId: string,
  actor: { userId: string; name: string },
  id: string,
  input: WebFormInput,
): Promise<WebForm> {
  const existing = await getWebForm(tenantId, id);
  if (!existing) throw new ServiceError(404, "Form not found");
  const patch: Partial<typeof webForms.$inferInsert> = {
    updatedAt: new Date(),
  };
  const changed: string[] = [];
  if (input.name !== undefined) {
    const name = cleanText(input.name, 150);
    if (name.length < 2)
      throw new ServiceError(400, "Form name must be at least 2 characters");
    if (name !== existing.name) {
      patch.name = name;
      changed.push("name");
    }
  }
  if (input.slug !== undefined) {
    const requested = slugifyForm(cleanText(input.slug, 120));
    if (requested && requested !== existing.slug) {
      patch.slug = await uniqueSlug(tenantId, requested, id);
      changed.push("slug");
    }
  }
  if (input.description !== undefined) {
    const description =
      typeof input.description === "string"
        ? input.description.trim().slice(0, 500) || null
        : null;
    if (description !== existing.description) {
      patch.description = description;
      changed.push("description");
    }
  }
  if (input.fields !== undefined) {
    const fields = validateFormFields(input.fields);
    if (JSON.stringify(fields) !== JSON.stringify(existing.fields)) {
      patch.fields = fields;
      changed.push("fields");
    }
  }
  if (input.settings !== undefined) {
    const settings = validateFormSettings(input.settings);
    if (JSON.stringify(settings) !== JSON.stringify(existing.settings)) {
      patch.settings = settings;
      changed.push("settings");
    }
  }
  if (
    input.isActive !== undefined &&
    Boolean(input.isActive) !== existing.isActive
  ) {
    patch.isActive = Boolean(input.isActive);
    changed.push("isActive");
  }
  if (!changed.length) return existing;
  const [updated] = await db
    .update(webForms)
    .set(patch)
    .where(and(eq(webForms.id, id), eq(webForms.tenantId, tenantId)))
    .returning();
  await writeAudit({
    tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "web_form.updated",
    entityType: "web_form",
    entityId: id,
    details: { fields: changed },
  });
  return updated;
}

export async function deleteWebForm(
  tenantId: string,
  actor: { userId: string; name: string },
  id: string,
): Promise<void> {
  const existing = await getWebForm(tenantId, id);
  if (!existing) throw new ServiceError(404, "Form not found");
  await db
    .delete(webForms)
    .where(and(eq(webForms.id, id), eq(webForms.tenantId, tenantId)));
  await writeAudit({
    tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "web_form.deleted",
    entityType: "web_form",
    entityId: id,
    details: { name: existing.name, slug: existing.slug },
  });
}

/** Public lookup by tenant-scoped slug. Returns null when inactive/missing. */
export async function getPublicWebForm(
  tenantId: string,
  slug: string,
): Promise<WebForm | null> {
  const [row] = await db
    .select()
    .from(webForms)
    .where(
      and(
        eq(webForms.tenantId, tenantId),
        eq(webForms.slug, slug),
        eq(webForms.isActive, true),
      ),
    )
    .limit(1);
  return row ?? null;
}

export type FormSubmissionResult = {
  ticketId: string;
  ticketNumber: number;
  customerId: string;
  successMessage: string;
  redirectUrl: string | null;
};

function formatAnswer(field: WebFormField, value: unknown): string {
  if (field.type === "checkbox")
    return value === true || value === "true" || value === "on" ? "Yes" : "No";
  if (Array.isArray(value)) return value.map(String).join(", ");
  return typeof value === "string" ? value : String(value ?? "");
}

/** Validate + process a public form submission into a customer and ticket. */
export async function submitWebForm(
  tenantId: string,
  form: WebForm,
  payload: Record<string, unknown>,
): Promise<FormSubmissionResult> {
  const values: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const field of form.fields) {
    const raw = payload[field.key];
    if (field.type === "checkbox") {
      const checked =
        raw === true || raw === "true" || raw === "on" || raw === "1";
      if (field.required && !checked) errors.push(`${field.label} is required`);
      values[field.key] = checked;
      continue;
    }
    const str =
      typeof raw === "string"
        ? raw.trim()
        : raw === undefined || raw === null
          ? ""
          : String(raw).trim();
    if (!str) {
      if (field.required) errors.push(`${field.label} is required`);
      values[field.key] = "";
      continue;
    }
    if (str.length > 5000) {
      errors.push(`${field.label} is too long`);
      continue;
    }
    if (field.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str)) {
      errors.push(`${field.label} must be a valid email address`);
      continue;
    }
    if (
      field.type === "select" &&
      field.options &&
      !field.options.includes(str)
    ) {
      errors.push(`${field.label} has an invalid choice`);
      continue;
    }
    values[field.key] = str;
  }
  // Honeypot field used by the public form page to deter bots.
  if (typeof payload.website_url === "string" && payload.website_url.trim()) {
    throw new ServiceError(400, "Submission rejected");
  }
  if (errors.length) throw new ServiceError(400, errors.join("; "));

  const pick = (...keys: string[]) => {
    for (const key of keys) {
      const v = values[key];
      if (typeof v === "string" && v) return v;
    }
    return "";
  };
  const email = pick("email", "contact_email", "email_address").toLowerCase();
  const name =
    pick("name", "full_name", "contact_name", "requester_name") ||
    (email ? email.split("@")[0] : "Website visitor");
  const subject = (
    pick("subject", "request_subject", "title") || `${form.name} submission`
  ).slice(0, 300);

  let customerId: string;
  const [existing] = email
    ? await db
        .select()
        .from(customers)
        .where(
          and(eq(customers.tenantId, tenantId), eq(customers.email, email)),
        )
        .limit(1)
    : [];
  if (existing) {
    customerId = existing.id;
    if (name && (!existing.name || existing.name.startsWith("Website"))) {
      await db
        .update(customers)
        .set({ name, updatedAt: new Date() })
        .where(eq(customers.id, existing.id));
    }
  } else {
    const [created] = await db
      .insert(customers)
      .values({
        tenantId,
        name: name.slice(0, 200),
        email: email || null,
        phone: pick("phone", "phone_number").slice(0, 50) || null,
        company:
          pick("company", "organisation", "organization").slice(0, 200) || null,
        metadata: { source: "web_form", formSlug: form.slug },
      })
      .returning();
    customerId = created.id;
  }

  const bodyLines = form.fields
    .filter(
      (f) =>
        ![
          "name",
          "email",
          "subject",
          "full_name",
          "contact_name",
          "requester_name",
          "contact_email",
          "email_address",
        ].includes(f.key),
    )
    .map((f) => `${f.label}: ${formatAnswer(f, values[f.key])}`)
    .filter((line) => !line.endsWith(": "));
  const body =
    bodyLines.join("\n") ||
    `Submitted via ${form.name} by ${name}${email ? ` (${email})` : ""}`;

  const settings = (form.settings ?? {}) as WebFormSettings;
  const tenantRow = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  const tenantSettings = getSettings(tenantRow[0]?.settings);

  let departmentId: string | null = null;
  if (settings.defaultDepartmentId) {
    const [dept] = await db
      .select({ id: departments.id, isActive: departments.isActive })
      .from(departments)
      .where(
        and(
          eq(departments.id, settings.defaultDepartmentId),
          eq(departments.tenantId, tenantId),
        ),
      )
      .limit(1);
    if (dept?.isActive) departmentId = dept.id;
  }
  let type: string | undefined = settings.defaultType;
  if (type) {
    const [tt] = await db
      .select({ slug: ticketTypes.slug })
      .from(ticketTypes)
      .where(
        and(
          eq(ticketTypes.tenantId, tenantId),
          eq(ticketTypes.slug, type),
          eq(ticketTypes.isActive, true),
        ),
      )
      .limit(1);
    if (!tt) type = undefined;
  }

  const ticket = await createTicket({
    tenantId,
    subject,
    body,
    customerId,
    priority: settings.defaultPriority ?? "medium",
    type,
    departmentId,
    channel: "portal",
    source: `web-form:${form.slug}`,
    tags: settings.tags ?? [],
    authorName: name,
  });

  await db
    .update(webForms)
    .set({
      submissionCount: sql`${webForms.submissionCount} + 1`,
      updatedAt: new Date(),
    })
    .where(and(eq(webForms.id, form.id), eq(webForms.tenantId, tenantId)));

  await writeAudit({
    tenantId,
    actorId: null,
    actorName: name,
    action: "web_form.submitted",
    entityType: "web_form",
    entityId: form.id,
    details: {
      slug: form.slug,
      ticketId: ticket.id,
      ticketNumber: ticket.number,
      customerId,
    },
  });

  return {
    ticketId: ticket.id,
    ticketNumber: ticket.number,
    customerId,
    successMessage:
      settings.successMessage ||
      "Thanks! Your request has been received and our team will get back to you shortly.",
    redirectUrl: settings.redirectUrl ?? null,
  };
}
