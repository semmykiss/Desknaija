/**
 * pure import/export definitions and validation.
 *
 * No DB or framework imports so the CSV shapes, header aliases and row rules
 * can be unit-tested in isolation. The service layer applies validated rows.
 */
import { parseCsv } from "@/lib/csv";

export const DATA_ENTITIES = ["customers", "tickets", "kb_articles"] as const;
export type DataEntity = (typeof DATA_ENTITIES)[number];

export const DATA_FORMATS = ["csv", "json"] as const;
export type DataFormat = (typeof DATA_FORMATS)[number];

export const IMPORT_MAX_FILE_BYTES = 2 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 5000;
export const EXPORT_MAX_ROWS = 5000;

export type ImportRowError = { row: number; message: string };
export type ParseResult<T> = {
  rows: T[];
  errors: ImportRowError[];
  totalRows: number;
};

export type EntityDef = {
  entity: DataEntity;
  label: string;
  plural: string;
  description: string;
  /** Permission needed to export this entity in addition to data.export. */
  viewPermission: string;
  /** Permission needed to import this entity in addition to data.import. */
  managePermission: string;
  /** Ordered export columns: internal key -> CSV header label. */
  columns: Array<{ key: string; label: string }>;
  /** Import header aliases keyed by internal field. */
  aliases: Record<string, string[]>;
};

export const DATA_ENTITY_DEFS: Record<DataEntity, EntityDef> = {
  customers: {
    entity: "customers",
    label: "Customer",
    plural: "Customers",
    description:
      "Contacts with email, phone, company and profile details. Imports upsert by email.",
    viewPermission: "customer.view",
    managePermission: "customer.edit",
    columns: [
      { key: "id", label: "id" },
      { key: "name", label: "name" },
      { key: "email", label: "email" },
      { key: "phone", label: "phone" },
      { key: "company", label: "company" },
      { key: "jobTitle", label: "job_title" },
      { key: "website", label: "website" },
      { key: "address", label: "address" },
      { key: "city", label: "city" },
      { key: "country", label: "country" },
      { key: "notes", label: "notes" },
      { key: "ticketCount", label: "ticket_count" },
      { key: "openCount", label: "open_ticket_count" },
      { key: "createdAt", label: "created_at" },
      { key: "updatedAt", label: "updated_at" },
    ],
    aliases: {
      name: ["name", "fullname", "customername", "contactname"],
      email: ["email", "emailaddress", "mail"],
      phone: ["phone", "phonenumber", "mobile", "tel", "telephone"],
      company: [
        "company",
        "companyname",
        "organization",
        "organisation",
        "business",
      ],
      jobTitle: ["jobtitle", "title", "role", "position"],
      website: ["website", "url", "web"],
      address: ["address", "street", "streetaddress"],
      city: ["city", "town"],
      country: ["country"],
      notes: ["notes", "note", "description"],
    },
  },
  tickets: {
    entity: "tickets",
    label: "Ticket",
    plural: "Tickets",
    description:
      "Tickets with customer, assignee and department context. Imports create new tickets.",
    viewPermission: "ticket.view",
    managePermission: "ticket.create",
    columns: [
      { key: "id", label: "id" },
      { key: "number", label: "number" },
      { key: "subject", label: "subject" },
      { key: "description", label: "description" },
      { key: "status", label: "status" },
      { key: "priority", label: "priority" },
      { key: "type", label: "type" },
      { key: "category", label: "category" },
      { key: "channel", label: "channel" },
      { key: "tags", label: "tags" },
      { key: "customerId", label: "customer_id" },
      { key: "customerName", label: "customer_name" },
      { key: "customerEmail", label: "customer_email" },
      { key: "customerPhone", label: "customer_phone" },
      { key: "customerCompany", label: "customer_company" },
      { key: "assigneeId", label: "assignee_id" },
      { key: "assigneeName", label: "assignee_name" },
      { key: "assigneeEmail", label: "assignee_email" },
      { key: "departmentId", label: "department_id" },
      { key: "departmentName", label: "department_name" },
      { key: "groupId", label: "group_id" },
      { key: "groupName", label: "group_name" },
      { key: "satisfactionScore", label: "satisfaction_score" },
      { key: "firstResponseAt", label: "first_response_at" },
      { key: "resolvedAt", label: "resolved_at" },
      { key: "closedAt", label: "closed_at" },
      { key: "dueAt", label: "due_at" },
      { key: "createdAt", label: "created_at" },
      { key: "updatedAt", label: "updated_at" },
    ],
    aliases: {
      subject: ["subject", "title", "summary", "ticketsubject"],
      description: [
        "description",
        "body",
        "message",
        "details",
        "issue",
        "firstmessage",
      ],
      priority: ["priority", "urgency"],
      type: ["type", "tickettype"],
      category: ["category"],
      channel: ["channel", "source"],
      tags: ["tags", "tag", "labels"],
      status: ["status", "state"],
      customerEmail: [
        "customeremail",
        "email",
        "requesteremail",
        "contactemail",
      ],
      customerName: [
        "customername",
        "fullname",
        "requestername",
        "contactname",
        "name",
      ],
      customerPhone: [
        "customerphone",
        "phone",
        "requesterphone",
        "contactphone",
      ],
      customerCompany: ["customercompany", "company", "requestercompany"],
      assigneeEmail: ["assigneeemail", "assignee", "agentemail", "agent"],
      department: ["department", "departmentname", "departmentid"],
    },
  },
  kb_articles: {
    entity: "kb_articles",
    label: "Knowledge base article",
    plural: "Knowledge base",
    description:
      "Help-centre articles with slug, body and publish state. Imports upsert by slug.",
    viewPermission: "kb.view",
    managePermission: "kb.manage",
    columns: [
      { key: "id", label: "id" },
      { key: "title", label: "title" },
      { key: "slug", label: "slug" },
      { key: "body", label: "body" },
      { key: "category", label: "category" },
      { key: "categoryName", label: "category_name" },
      { key: "published", label: "published" },
      { key: "viewCount", label: "view_count" },
      { key: "createdAt", label: "created_at" },
      { key: "updatedAt", label: "updated_at" },
    ],
    aliases: {
      title: ["title", "name", "subject"],
      slug: ["slug", "urlslug", "permalink"],
      body: ["body", "content", "article", "text", "description"],
      category: ["category", "categoryname", "topic"],
      published: ["published", "status", "live", "isPublished"],
    },
  },
};

export const TICKET_PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export const TICKET_STATUSES = [
  "open",
  "pending",
  "resolved",
  "closed",
] as const;
export const TICKET_CHANNELS = [
  "email",
  "portal",
  "chat",
  "call",
  "whatsapp",
  "api",
  "facebook",
  "instagram",
  "x",
  "sms",
] as const;

export type CustomerImportRow = {
  row: number;
  name: string;
  email: string;
  phone: string;
  company: string;
  profile: Record<string, string>;
};

export type TicketImportRow = {
  row: number;
  subject: string;
  description: string;
  priority: (typeof TICKET_PRIORITIES)[number];
  type: string;
  category: string;
  channel: (typeof TICKET_CHANNELS)[number];
  tags: string[];
  status: (typeof TICKET_STATUSES)[number];
  customerEmail: string;
  customerName: string;
  customerPhone: string;
  customerCompany: string;
  assigneeEmail: string;
  department: string;
};

export type KbImportRow = {
  row: number;
  title: string;
  slug: string;
  body: string;
  category: string;
  published: boolean;
};

export type ImportRow = CustomerImportRow | TicketImportRow | KbImportRow;

export function normalizeHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function normalizeAlias(alias: string): string {
  return normalizeHeader(alias);
}

/** Map internal field names to their column index using header aliases. */
export function buildHeaderMap(
  def: EntityDef,
  header: string[],
): Record<string, number> {
  const normalized = header.map(normalizeHeader);
  const map: Record<string, number> = {};
  for (const [field, aliases] of Object.entries(def.aliases)) {
    const wanted = aliases.map(normalizeAlias);
    const index = normalized.findIndex((h) => wanted.includes(h));
    if (index >= 0) map[field] = index;
  }
  return map;
}

function cell(row: string[], index: number | undefined): string {
  if (index === undefined) return "";
  return (row[index] ?? "").trim();
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "")
      .slice(0, 120) || "article"
  );
}

export function splitTags(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,;|]/)) {
    const tag = part.trim().toLowerCase().slice(0, 60);
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      out.push(tag);
    }
  }
  return out.slice(0, 20);
}

export function parseBoolean(raw: string, fallback: boolean): boolean {
  const v = raw.trim().toLowerCase();
  if (!v) return fallback;
  if (["true", "1", "yes", "y", "published", "live", "on"].includes(v))
    return true;
  if (["false", "0", "no", "n", "draft", "unpublished", "off"].includes(v))
    return false;
  return fallback;
}

/** Template header row for an entity (the first row of a downloadable template). */
export function templateHeaders(entity: DataEntity): string[] {
  const def = DATA_ENTITY_DEFS[entity];
  return Object.keys(def.aliases).map((field) => {
    const preferred = def.aliases[field][0];
    // Present headers in the human-friendly snake_case style used in exports.
    return preferred.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  });
}

/** Template CSV text (headers only) for an entity. */
export function templateCsv(entity: DataEntity): string {
  return templateHeaders(entity).join(",");
}

function validateCustomerRows(
  def: EntityDef,
  headerMap: Record<string, number>,
  dataRows: string[][],
): ParseResult<CustomerImportRow> {
  const errors: ImportRowError[] = [];
  const rows: CustomerImportRow[] = [];
  const limits: Record<string, number> = {
    jobTitle: 120,
    website: 500,
    address: 500,
    city: 120,
    country: 120,
    notes: 4000,
  };
  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i];
    const rowNumber = i + 2;
    const name = cell(row, headerMap.name);
    const email = cell(row, headerMap.email).toLowerCase();
    const phone = cell(row, headerMap.phone);
    const company = cell(row, headerMap.company);
    const profile: Record<string, string> = {
      jobTitle: cell(row, headerMap.jobTitle),
      website: cell(row, headerMap.website),
      address: cell(row, headerMap.address),
      city: cell(row, headerMap.city),
      country: cell(row, headerMap.country),
      notes: cell(row, headerMap.notes),
    };
    if (name.length < 2 || name.length > 200) {
      errors.push({
        row: rowNumber,
        message: "Name is required (2-200 characters)",
      });
      continue;
    }
    if (email && (email.length > 320 || !isValidEmail(email))) {
      errors.push({ row: rowNumber, message: "Invalid email address" });
      continue;
    }
    if (phone.length > 50) {
      errors.push({
        row: rowNumber,
        message: "Phone is too long (max 50 characters)",
      });
      continue;
    }
    if (company.length > 200) {
      errors.push({
        row: rowNumber,
        message: "Company is too long (max 200 characters)",
      });
      continue;
    }
    const tooLong = Object.entries(profile).find(
      ([key, value]) => value.length > limits[key],
    );
    if (tooLong) {
      errors.push({ row: rowNumber, message: `${tooLong[0]} is too long` });
      continue;
    }
    rows.push({ row: rowNumber, name, email, phone, company, profile });
  }
  return { rows, errors, totalRows: dataRows.length };
}

function validateTicketRows(
  def: EntityDef,
  headerMap: Record<string, number>,
  dataRows: string[][],
): ParseResult<TicketImportRow> {
  const errors: ImportRowError[] = [];
  const rows: TicketImportRow[] = [];
  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i];
    const rowNumber = i + 2;
    const subject = cell(row, headerMap.subject);
    const description = cell(row, headerMap.description);
    const priorityRaw = cell(row, headerMap.priority).toLowerCase() || "medium";
    const statusRaw = cell(row, headerMap.status).toLowerCase() || "open";
    const channelRaw = cell(row, headerMap.channel).toLowerCase() || "portal";
    const typeRaw = cell(row, headerMap.type).toLowerCase() || "question";
    const category = cell(row, headerMap.category);
    const customerEmail = cell(row, headerMap.customerEmail).toLowerCase();
    const customerName = cell(row, headerMap.customerName);
    const customerPhone = cell(row, headerMap.customerPhone);
    const customerCompany = cell(row, headerMap.customerCompany);
    const assigneeEmail = cell(row, headerMap.assigneeEmail).toLowerCase();
    const department = cell(row, headerMap.department);
    const tags = splitTags(cell(row, headerMap.tags));

    if (subject.length < 2 || subject.length > 300) {
      errors.push({
        row: rowNumber,
        message: "Subject is required (2-300 characters)",
      });
      continue;
    }
    if (description.length < 1 || description.length > 20_000) {
      errors.push({
        row: rowNumber,
        message: "Description is required (max 20,000 characters)",
      });
      continue;
    }
    if (!(TICKET_PRIORITIES as readonly string[]).includes(priorityRaw)) {
      errors.push({
        row: rowNumber,
        message: "Priority must be low, medium, high or urgent",
      });
      continue;
    }
    if (!(TICKET_STATUSES as readonly string[]).includes(statusRaw)) {
      errors.push({
        row: rowNumber,
        message: "Status must be open, pending, resolved or closed",
      });
      continue;
    }
    if (!(TICKET_CHANNELS as readonly string[]).includes(channelRaw)) {
      errors.push({
        row: rowNumber,
        message:
          "Channel must be email, portal, chat, call, whatsapp, api, facebook, instagram, x or sms",
      });
      continue;
    }
    if (typeRaw.length < 1 || typeRaw.length > 60) {
      errors.push({
        row: rowNumber,
        message: "Type is too long (max 60 characters)",
      });
      continue;
    }
    if (category.length > 100) {
      errors.push({
        row: rowNumber,
        message: "Category is too long (max 100 characters)",
      });
      continue;
    }
    if (
      customerEmail &&
      (customerEmail.length > 320 || !isValidEmail(customerEmail))
    ) {
      errors.push({
        row: rowNumber,
        message: "Invalid customer email address",
      });
      continue;
    }
    if (customerName.length > 200) {
      errors.push({
        row: rowNumber,
        message: "Customer name is too long (max 200 characters)",
      });
      continue;
    }
    if (customerPhone.length > 50) {
      errors.push({
        row: rowNumber,
        message: "Customer phone is too long (max 50 characters)",
      });
      continue;
    }
    if (customerCompany.length > 200) {
      errors.push({
        row: rowNumber,
        message: "Customer company is too long (max 200 characters)",
      });
      continue;
    }
    if (
      assigneeEmail &&
      (assigneeEmail.length > 320 || !isValidEmail(assigneeEmail))
    ) {
      errors.push({
        row: rowNumber,
        message: "Invalid assignee email address",
      });
      continue;
    }
    if (department.length > 200) {
      errors.push({
        row: rowNumber,
        message: "Department is too long (max 200 characters)",
      });
      continue;
    }
    rows.push({
      row: rowNumber,
      subject,
      description,
      priority: priorityRaw as TicketImportRow["priority"],
      type: typeRaw,
      category,
      channel: channelRaw as TicketImportRow["channel"],
      tags,
      status: statusRaw as TicketImportRow["status"],
      customerEmail,
      customerName,
      customerPhone,
      customerCompany,
      assigneeEmail,
      department,
    });
  }
  return { rows, errors, totalRows: dataRows.length };
}

function validateKbRows(
  def: EntityDef,
  headerMap: Record<string, number>,
  dataRows: string[][],
): ParseResult<KbImportRow> {
  const errors: ImportRowError[] = [];
  const rows: KbImportRow[] = [];
  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i];
    const rowNumber = i + 2;
    const title = cell(row, headerMap.title);
    const body = cell(row, headerMap.body);
    const rawSlug = cell(row, headerMap.slug);
    const category = cell(row, headerMap.category);
    const published = parseBoolean(cell(row, headerMap.published), false);
    if (title.length < 2 || title.length > 300) {
      errors.push({
        row: rowNumber,
        message: "Title is required (2-300 characters)",
      });
      continue;
    }
    if (body.length < 1) {
      errors.push({ row: rowNumber, message: "Body is required" });
      continue;
    }
    if (rawSlug && rawSlug.length > 300) {
      errors.push({
        row: rowNumber,
        message: "Slug is too long (max 300 characters)",
      });
      continue;
    }
    if (category.length > 200) {
      errors.push({
        row: rowNumber,
        message: "Category is too long (max 200 characters)",
      });
      continue;
    }
    const slug = rawSlug ? slugify(rawSlug).slice(0, 300) : "";
    rows.push({ row: rowNumber, title, slug, body, category, published });
  }
  return { rows, errors, totalRows: dataRows.length };
}

/**
 * Parse and validate an import CSV for an entity. Row-level problems are
 * collected in `errors` (1-based spreadsheet row numbers, header is row 1)
 * while valid rows are returned for the service to apply.
 */
export function parseImportRows(
  entity: "customers",
  csvText: string,
): ParseResult<CustomerImportRow>;
export function parseImportRows(
  entity: "tickets",
  csvText: string,
): ParseResult<TicketImportRow>;
export function parseImportRows(
  entity: "kb_articles",
  csvText: string,
): ParseResult<KbImportRow>;
export function parseImportRows(
  entity: DataEntity,
  csvText: string,
): ParseResult<ImportRow>;
export function parseImportRows(
  entity: DataEntity,
  csvText: string,
): ParseResult<ImportRow> {
  const def = DATA_ENTITY_DEFS[entity];
  const parsed = parseCsv(csvText);
  if (parsed.length === 0) {
    return {
      rows: [],
      errors: [{ row: 1, message: "The CSV file is empty" }],
      totalRows: 0,
    };
  }
  const headerMap = buildHeaderMap(def, parsed[0]);
  const requiredFields =
    entity === "customers"
      ? ["name"]
      : entity === "tickets"
        ? ["subject", "description"]
        : ["title", "body"];
  const missing = requiredFields.filter((f) => headerMap[f] === undefined);
  if (missing.length > 0) {
    return {
      rows: [],
      errors: [
        {
          row: 1,
          message: `Missing required column${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}. Download the template for the expected headers.`,
        },
      ],
      totalRows: Math.max(0, parsed.length - 1),
    };
  }
  const dataRows = parsed.slice(1);
  if (dataRows.length === 0) {
    return {
      rows: [],
      errors: [{ row: 1, message: "The CSV has headers but no data rows" }],
      totalRows: 0,
    };
  }
  if (dataRows.length > IMPORT_MAX_ROWS) {
    return {
      rows: [],
      errors: [
        {
          row: 1,
          message: `Too many rows (max ${IMPORT_MAX_ROWS} per import)`,
        },
      ],
      totalRows: dataRows.length,
    };
  }
  if (entity === "customers")
    return validateCustomerRows(
      def,
      headerMap,
      dataRows,
    ) as ParseResult<ImportRow>;
  if (entity === "tickets")
    return validateTicketRows(
      def,
      headerMap,
      dataRows,
    ) as ParseResult<ImportRow>;
  return validateKbRows(def, headerMap, dataRows) as ParseResult<ImportRow>;
}

/** Guard against spreadsheet formula injection without mangling phone numbers. */
export function sanitizeSpreadsheetCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  if (!text) return "";
  if (/^[=@\t\r]/.test(text)) return `'${text}`;
  if (/^[+-]/.test(text) && !/^[+-][\d\s().-]+$/.test(text)) return `'${text}`;
  return text;
}

/** Render exported rows as CSV or JSON using the entity's column definitions. */
export function serializeExport(
  entity: DataEntity,
  rows: Array<Record<string, unknown>>,
  format: DataFormat,
): string {
  const def = DATA_ENTITY_DEFS[entity];
  if (format === "json") {
    return JSON.stringify(
      rows.map((row) =>
        Object.fromEntries(
          def.columns.map((c) => [c.label, row[c.key] ?? null]),
        ),
      ),
      null,
      2,
    );
  }
  const escape = (value: string) =>
    /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const lines = [def.columns.map((c) => escape(c.label)).join(",")];
  for (const row of rows) {
    lines.push(
      def.columns
        .map((c) => escape(sanitizeSpreadsheetCell(row[c.key])))
        .join(","),
    );
  }
  return lines.join("\r\n");
}

export function exportFilename(
  entity: DataEntity,
  format: DataFormat,
  now: Date = new Date(),
): string {
  const stamp = now.toISOString().slice(0, 19).replace(/[:T]/g, "-");
  return `desknaija-${entity.replace(/_/g, "-")}-${stamp}.${format}`;
}
