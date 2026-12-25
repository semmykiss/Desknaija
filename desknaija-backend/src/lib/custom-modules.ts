/**
 * Workspace Studio - custom modules (pure validation helpers).
 *
 * A custom module is a tenant-defined register (Patients, Properties, Orders,
 * ...) with a typed field schema. Records live in `custom_module_records.data`
 * keyed by field.key. No database access here so the rules are unit-testable
 * and shared by the API service.
 */
import type { ModuleFieldDef, ModuleFieldType } from "@/lib/db/schema";
import { slugifyKey } from "./industry-presets";

export const MODULE_FIELD_TYPES: ModuleFieldType[] = [
  "text",
  "textarea",
  "number",
  "date",
  "select",
  "checkbox",
];
export const MAX_MODULE_FIELDS = 30;
export const MAX_MODULE_OPTIONS = 50;

export const MODULE_FIELD_TYPE_LABELS: Record<ModuleFieldType, string> = {
  text: "Short text",
  textarea: "Long text",
  number: "Number",
  date: "Date",
  select: "Dropdown",
  checkbox: "Checkbox",
};

export type ModuleFieldsResult =
  { ok: true; fields: ModuleFieldDef[] } | { ok: false; error: string };

/** Validate + normalise the editable field schema of a module. */
export function validateModuleFields(raw: unknown): ModuleFieldsResult {
  if (!Array.isArray(raw)) return { ok: false, error: "Fields must be a list" };
  if (raw.length > MAX_MODULE_FIELDS)
    return {
      ok: false,
      error: `A module can have at most ${MAX_MODULE_FIELDS} fields`,
    };

  const fields: ModuleFieldDef[] = [];
  const used = new Set<string>();

  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, error: `Field ${i + 1} is invalid` };
    }
    const input = item as Record<string, unknown>;
    const label =
      typeof input.label === "string"
        ? input.label.trim().replace(/\s+/g, " ")
        : "";
    if (!label) return { ok: false, error: `Field ${i + 1} needs a label` };
    if (label.length > 80)
      return {
        ok: false,
        error: `Field "${label.slice(0, 30)}..." label is too long (max 80)`,
      };

    const type = String(input.type ?? "");
    if (!MODULE_FIELD_TYPES.includes(type as ModuleFieldType)) {
      return { ok: false, error: `Field "${label}" has an unknown type` };
    }
    const fieldType = type as ModuleFieldType;

    let base =
      typeof input.key === "string" && input.key.trim()
        ? slugifyKey(input.key, 40)
        : slugifyKey(label, 40);
    if (!base) base = `field-${i + 1}`;
    let key = base;
    let n = 2;
    while (used.has(key)) key = `${base}-${n++}`;
    used.add(key);

    let options: string[] | undefined;
    if (fieldType === "select") {
      if (!Array.isArray(input.options))
        return {
          ok: false,
          error: `Field "${label}" needs at least one option`,
        };
      const cleaned: string[] = [];
      for (const o of input.options) {
        if (typeof o !== "string") continue;
        const v = o.trim().slice(0, 100);
        if (v && !cleaned.includes(v)) cleaned.push(v);
      }
      if (cleaned.length === 0)
        return {
          ok: false,
          error: `Field "${label}" needs at least one option`,
        };
      if (cleaned.length > MAX_MODULE_OPTIONS) {
        return {
          ok: false,
          error: `Field "${label}" can have at most ${MAX_MODULE_OPTIONS} options`,
        };
      }
      options = cleaned;
    }

    const helpText =
      typeof input.helpText === "string"
        ? input.helpText.trim().slice(0, 300)
        : "";
    const def: ModuleFieldDef = { key, label, type: fieldType };
    if (options) def.options = options;
    if (helpText) def.helpText = helpText;
    if (input.required === true) def.required = true;
    fields.push(def);
  }

  return { ok: true, fields };
}

export type RecordDataResult =
  { ok: true; data: Record<string, unknown> } | { ok: false; error: string };

/** Validate record values against a module's field schema. */
export function validateRecordData(
  fields: ModuleFieldDef[],
  raw: unknown,
): RecordDataResult {
  if (raw === undefined || raw === null) raw = {};
  if (typeof raw !== "object" || Array.isArray(raw))
    return { ok: false, error: "Record values must be an object" };
  const input = raw as Record<string, unknown>;
  const data: Record<string, unknown> = {};

  for (const field of fields) {
    const value = input[field.key];
    const empty = value === undefined || value === null || value === "";

    if (field.type === "checkbox") {
      if (empty) {
        if (field.required)
          return { ok: false, error: `"${field.label}" must be ticked` };
        continue;
      }
      if (typeof value !== "boolean")
        return { ok: false, error: `"${field.label}" must be true or false` };
      if (field.required && value !== true)
        return { ok: false, error: `"${field.label}" must be ticked` };
      data[field.key] = value;
      continue;
    }

    if (empty) {
      if (field.required)
        return { ok: false, error: `"${field.label}" is required` };
      continue;
    }

    switch (field.type) {
      case "text": {
        if (typeof value !== "string")
          return { ok: false, error: `"${field.label}" must be text` };
        const v = value.trim();
        if (!v) {
          if (field.required)
            return { ok: false, error: `"${field.label}" is required` };
          continue;
        }
        if (v.length > 500)
          return {
            ok: false,
            error: `"${field.label}" is too long (max 500 characters)`,
          };
        data[field.key] = v;
        break;
      }
      case "textarea": {
        if (typeof value !== "string")
          return { ok: false, error: `"${field.label}" must be text` };
        const v = value.trim();
        if (!v) {
          if (field.required)
            return { ok: false, error: `"${field.label}" is required` };
          continue;
        }
        if (v.length > 10000)
          return {
            ok: false,
            error: `"${field.label}" is too long (max 10,000 characters)`,
          };
        data[field.key] = v;
        break;
      }
      case "number": {
        if (typeof value !== "number" || !Number.isFinite(value)) {
          return { ok: false, error: `"${field.label}" must be a number` };
        }
        if (Math.abs(value) > 1e15)
          return { ok: false, error: `"${field.label}" is out of range` };
        data[field.key] = value;
        break;
      }
      case "date": {
        if (
          typeof value !== "string" ||
          !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
          Number.isNaN(Date.parse(value))
        ) {
          return {
            ok: false,
            error: `"${field.label}" must be a date (YYYY-MM-DD)`,
          };
        }
        data[field.key] = value;
        break;
      }
      case "select": {
        if (
          typeof value !== "string" ||
          !(field.options ?? []).includes(value)
        ) {
          return { ok: false, error: `"${field.label}" has an invalid option` };
        }
        data[field.key] = value;
        break;
      }
      default:
        return {
          ok: false,
          error: `"${field.label}" has an unsupported field type`,
        };
    }
  }

  return { ok: true, data };
}

/** Human-readable rendering of a record value for list/table display. */
export function displayRecordValue(
  field: ModuleFieldDef,
  value: unknown,
): string {
  if (value === undefined || value === null || value === "") return " - ";
  switch (field.type) {
    case "checkbox":
      return value ? "Yes" : "No";
    case "number":
      return typeof value === "number"
        ? value.toLocaleString("en-NG")
        : String(value);
    default:
      return String(value);
  }
}
