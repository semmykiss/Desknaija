/**
 * ticket taxonomy: editable ticket types + custom fields.
 *
 * Field values live in `tickets.custom_fields` (jsonb, keyed by field slug).
 * Validation is server-side: a value is only accepted when the field exists,
 * is active, applies to the ticket's department, and matches its type.
 * Required fields must be present and non-empty.
 */
import { db } from "@/lib/db";
import {
  customFields,
  ticketTypes,
  type CustomFieldType,
} from "@/lib/db/schema";
import { and, eq, or, asc, isNull } from "drizzle-orm";

export const FIELD_TYPES: CustomFieldType[] = [
  "text",
  "textarea",
  "number",
  "date",
  "select",
  "multiselect",
  "checkbox",
];

/** Built-in ticket types seeded for every tenant (slugs match legacy `tickets.type` values). */
export const DEFAULT_TICKET_TYPES = [
  {
    name: "Question",
    slug: "question",
    description: "General questions and how-to help",
    position: 0,
  },
  {
    name: "Incident",
    slug: "incident",
    description: "Something is broken or degraded",
    position: 1,
  },
  {
    name: "Problem",
    slug: "problem",
    description: "Ongoing issues needing root-cause work",
    position: 2,
  },
  {
    name: "Feature",
    slug: "feature",
    description: "Feature requests and enhancements",
    position: 3,
  },
] as const;

/** Idempotently ensure the built-in ticket types exist for a tenant. */
export async function ensureDefaultTicketTypes(
  tenantId: string,
): Promise<void> {
  const { ticketTypes } = await import("@/lib/db/schema");
  await db
    .insert(ticketTypes)
    .values(
      DEFAULT_TICKET_TYPES.map((t) => ({
        tenantId,
        name: t.name,
        slug: t.slug,
        description: t.description,
        position: t.position,
      })),
    )
    .onConflictDoNothing();
}

export type FieldDef = {
  id: string;
  slug: string;
  name: string;
  fieldType: CustomFieldType;
  options: Array<{ value: string; label?: string } | string>;
  isRequired: boolean;
  departmentId: string | null;
};

/** Active types applicable to a department (tenant-wide + that department). */
export async function listActiveTicketTypes(
  tenantId: string,
  departmentId: string | null,
): Promise<Array<{ slug: string; name: string; color: string }>> {
  const scope = departmentId
    ? or(
        isNull(ticketTypes.departmentId),
        eq(ticketTypes.departmentId, departmentId),
      )
    : isNull(ticketTypes.departmentId);
  const rows = await db
    .select({
      slug: ticketTypes.slug,
      name: ticketTypes.name,
      color: ticketTypes.color,
    })
    .from(ticketTypes)
    .where(
      and(
        eq(ticketTypes.tenantId, tenantId),
        eq(ticketTypes.isActive, true),
        scope,
      ),
    )
    .orderBy(asc(ticketTypes.position), asc(ticketTypes.name));
  return rows;
}

/** Active fields applicable to a department (tenant-wide + that department). */
export async function listActiveCustomFields(
  tenantId: string,
  departmentId: string | null,
): Promise<FieldDef[]> {
  const scope = departmentId
    ? or(
        isNull(customFields.departmentId),
        eq(customFields.departmentId, departmentId),
      )
    : isNull(customFields.departmentId);
  const rows = await db
    .select()
    .from(customFields)
    .where(
      and(
        eq(customFields.tenantId, tenantId),
        eq(customFields.isActive, true),
        scope,
      ),
    )
    .orderBy(asc(customFields.position), asc(customFields.name));
  return rows.map((f) => ({
    id: f.id,
    slug: f.slug,
    name: f.name,
    fieldType: f.fieldType,
    options: f.options ?? [],
    isRequired: f.isRequired,
    departmentId: f.departmentId,
  }));
}

/** Pure: is this single value valid for the field definition? */
export function validateFieldValue(
  field: Pick<FieldDef, "fieldType" | "options">,
  value: unknown,
): boolean {
  if (value === null || value === undefined || value === "") return false;
  switch (field.fieldType) {
    case "text":
    case "textarea":
      return (
        typeof value === "string" &&
        value.length <= (field.fieldType === "text" ? 2000 : 10000)
      );
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "date":
      return (
        typeof value === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        !Number.isNaN(Date.parse(value))
      );
    case "select": {
      if (typeof value !== "string") return false;
      const allowed = field.options.map((o) =>
        typeof o === "string" ? o : o.value,
      );
      return allowed.includes(value);
    }
    case "multiselect": {
      if (!Array.isArray(value)) return false;
      const allowed = field.options.map((o) =>
        typeof o === "string" ? o : o.value,
      );
      return value.every((v) => typeof v === "string" && allowed.includes(v));
    }
    case "checkbox":
      return typeof value === "boolean";
    default:
      return false;
  }
}

/** Pure: required fields must have a valid, non-empty value. */
export function missingRequiredFields(
  fields: FieldDef[],
  values: Record<string, unknown>,
): string[] {
  return fields
    .filter((f) => f.isRequired)
    .filter((f) => {
      const v = values[f.slug];
      if (v === null || v === undefined || v === "") return true;
      if (Array.isArray(v) && v.length === 0) return true;
      return false;
    })
    .map((f) => f.name);
}

export type ValidateResult =
  | { ok: true; values: Record<string, unknown>; typeSlug: string | null }
  | { ok: false; error: string };

/**
 * Validate a ticket's `type` + `customFields` against the tenant catalogue.
 * Unknown field keys are dropped; invalid values are refused with a message.
 * When `checkType` is false the type is passed through (legacy behaviour).
 */
export async function validateTicketFields(params: {
  tenantId: string;
  departmentId: string | null;
  type?: string | null;
  customFields?: Record<string, unknown> | null;
  checkType?: boolean;
  /** Skip the required-fields check (e.g. PATCH changing only the type). */
  skipRequiredCheck?: boolean;
}): Promise<ValidateResult> {
  const { tenantId, departmentId } = params;
  const checkType = params.checkType !== false;

  let typeSlug: string | null = params.type ?? null;
  if (checkType && typeSlug) {
    const types = await listActiveTicketTypes(tenantId, departmentId);
    if (!types.some((t) => t.slug === typeSlug)) {
      return { ok: false, error: "Unknown or inactive ticket type" };
    }
  }

  const rawValues = params.customFields ?? {};
  const fields = await listActiveCustomFields(tenantId, departmentId);
  const bySlug = new Map(fields.map((f) => [f.slug, f]));

  const values: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rawValues)) {
    const field = bySlug.get(key);
    if (!field) continue; // unknown keys are ignored
    if (value === null || value === undefined || value === "") continue; // empty = not set
    if (!validateFieldValue(field, value)) {
      return { ok: false, error: `Invalid value for “${field.name}”` };
    }
    values[key] = value;
  }

  if (!params.skipRequiredCheck) {
    const missing = missingRequiredFields(fields, values);
    if (missing.length) {
      return {
        ok: false,
        error: `Missing required field(s): ${missing.join(", ")}`,
      };
    }
  }

  return { ok: true, values, typeSlug };
}
