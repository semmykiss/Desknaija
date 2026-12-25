/**
 * bulk import/export service.
 *
 * Exports are tenant-scoped and respect the caller's visibility rules (ticket
 * scopes, customer visibility). Imports validate rows through the pure parser
 * in `@/lib/data-transfer`, then apply them through the same staff services
 * used by the dashboard (so SLA, automations, notifications and audit behave
 * identically). Every run is recorded in `data_transfer_jobs`.
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  customers,
  dataTransferJobs,
  departments,
  kbArticles,
  kbCategories,
  messages,
  tenants,
  tickets,
  users,
  type DataTransferJob,
} from "@/lib/db/schema";
import type { Actor } from "@/lib/authz/policy";
import { hasPermission, hasTenantScope } from "@/lib/authz/policy";
import { visibleTicketSql } from "@/lib/authz/scope";
import { writeAudit } from "@/lib/audit";
import { isFeatureEnabled } from "@/lib/features";
import { ticketCountsByCustomer } from "./customers";
import { listTickets } from "./tickets";
import { createStaffTicket, updateStaffTicket } from "./staff-tickets";
import { ServiceError } from "./errors";
import {
  DATA_ENTITY_DEFS,
  EXPORT_MAX_ROWS,
  exportFilename,
  parseImportRows,
  serializeExport,
  slugify,
  templateCsv,
  type CustomerImportRow,
  type DataEntity,
  type DataFormat,
  type ImportRowError,
  type KbImportRow,
  type TicketImportRow,
} from "@/lib/data-transfer";

export type TransferJobView = {
  id: string;
  kind: string;
  entity: string;
  format: string;
  filename: string | null;
  status: string;
  totalRows: number;
  createdRows: number;
  updatedRows: number;
  skippedRows: number;
  errors: ImportRowError[];
  filters: Record<string, unknown>;
  createdAt: string;
};

function serializeJob(row: DataTransferJob): TransferJobView {
  return {
    id: row.id,
    kind: row.kind,
    entity: row.entity,
    format: row.format,
    filename: row.filename,
    status: row.status,
    totalRows: row.totalRows,
    createdRows: row.createdRows,
    updatedRows: row.updatedRows,
    skippedRows: row.skippedRows,
    errors: (row.errors ?? []).map((e) => ({
      row: e.row ?? 0,
      message: e.message,
    })),
    filters: row.filters ?? {},
    createdAt: row.createdAt.toISOString(),
  };
}

export async function requireTransferEnabled(tenantId: string): Promise<void> {
  const [row] = await db
    .select({ settings: tenants.settings })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!isFeatureEnabled("importExport", row?.settings)) {
    throw new ServiceError(
      404,
      "Import / export is disabled for this workspace",
    );
  }
}

export async function listTransferJobs(
  actor: Actor,
  limit = 25,
): Promise<TransferJobView[]> {
  const rows = await db
    .select()
    .from(dataTransferJobs)
    .where(eq(dataTransferJobs.tenantId, actor.tenantId))
    .orderBy(desc(dataTransferJobs.createdAt))
    .limit(Math.min(100, Math.max(1, limit)));
  return rows.map(serializeJob);
}

export type TransferOverview = {
  counts: Record<DataEntity, number>;
  jobs: TransferJobView[];
};

export async function getTransferOverview(
  actor: Actor,
): Promise<TransferOverview> {
  const tenantId = actor.tenantId;
  const customerTenantWide = hasTenantScope(actor, "customer.view");
  const [customerRows, ticketRows, kbRows, jobs] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(customers)
      .where(
        customerTenantWide
          ? eq(customers.tenantId, tenantId)
          : and(
              eq(customers.tenantId, tenantId),
              sql`exists (select 1 from tickets where tickets.customer_id = customers.id and ${visibleTicketSql(actor)})`,
            ),
      ),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(tickets)
      .where(and(eq(tickets.tenantId, tenantId), visibleTicketSql(actor))),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(kbArticles)
      .where(eq(kbArticles.tenantId, tenantId)),
    listTransferJobs(actor, 20),
  ]);
  return {
    counts: {
      customers: Number(customerRows[0]?.count ?? 0),
      tickets: Number(ticketRows[0]?.count ?? 0),
      kb_articles: Number(kbRows[0]?.count ?? 0),
    },
    jobs,
  };
}

/* -------------------------------------------------------------------------- */
/* Export                                                                     */
/* -------------------------------------------------------------------------- */

export type ExportFilters = {
  status?: string;
  priority?: string;
  type?: string;
  channel?: string;
  departmentId?: string;
  assigneeId?: string;
  search?: string;
  sort?: string;
  published?: string;
};

function iso(value: Date | string | null | undefined): string {
  if (!value) return "";
  return value instanceof Date ? value.toISOString() : String(value);
}

async function exportCustomerRows(
  actor: Actor,
  filters: ExportFilters,
): Promise<Array<Record<string, unknown>>> {
  const tenantWide = hasTenantScope(actor, "customer.view");
  const rows = await db
    .select({ customer: customers })
    .from(customers)
    .where(
      tenantWide
        ? eq(customers.tenantId, actor.tenantId)
        : and(
            eq(customers.tenantId, actor.tenantId),
            sql`exists (select 1 from tickets where tickets.customer_id = customers.id and ${visibleTicketSql(actor)})`,
          ),
    )
    .orderBy(customers.createdAt)
    .limit(EXPORT_MAX_ROWS);

  const counts = await ticketCountsByCustomer(
    actor.tenantId,
    rows.map((r) => r.customer.id),
  );
  const search = filters.search?.trim().toLowerCase() ?? "";
  return rows
    .map(({ customer }) => {
      const meta = (customer.metadata ?? {}) as Record<string, unknown>;
      const profile = (meta.profile ?? {}) as Record<string, unknown>;
      return {
        id: customer.id,
        name: customer.name,
        email: customer.email ?? "",
        phone: customer.phone ?? "",
        company: customer.company ?? "",
        jobTitle: profile.jobTitle ?? "",
        website: profile.website ?? "",
        address: profile.address ?? "",
        city: profile.city ?? "",
        country: profile.country ?? "",
        notes: profile.notes ?? "",
        ticketCount: counts.get(customer.id)?.total ?? 0,
        openCount: counts.get(customer.id)?.open ?? 0,
        createdAt: iso(customer.createdAt),
        updatedAt: iso(customer.updatedAt),
      };
    })
    .filter((r) => {
      if (!search) return true;
      return [
        r.name,
        r.email,
        r.phone,
        r.company,
        r.jobTitle,
        r.city,
        r.country,
      ].some((v) =>
        String(v ?? "")
          .toLowerCase()
          .includes(search),
      );
    });
}

async function exportTicketRows(
  actor: Actor,
  filters: ExportFilters,
): Promise<Array<Record<string, unknown>>> {
  const rows = await listTickets(
    actor.tenantId,
    {
      status: filters.status,
      priority: filters.priority,
      type: filters.type,
      channel: filters.channel,
      departmentId: filters.departmentId,
      assigneeId: filters.assigneeId,
      search: filters.search,
      sort: filters.sort,
      limit: EXPORT_MAX_ROWS,
    },
    actor,
  );
  if (rows.length === 0) return [];

  const ticketIds = rows.map((r) => r.ticket.id);
  const assigneeIds = [
    ...new Set(
      rows
        .map((r) => r.ticket.assigneeId)
        .filter((v): v is string => Boolean(v)),
    ),
  ];

  const [firstMessages, assigneeRows] = await Promise.all([
    db
      .select({ ticketId: messages.ticketId, body: messages.body })
      .from(messages)
      .where(
        and(
          inArray(messages.ticketId, ticketIds),
          eq(messages.authorType, "customer"),
        ),
      )
      .orderBy(asc(messages.createdAt)),
    assigneeIds.length
      ? db
          .select({ id: users.id, email: users.email })
          .from(users)
          .where(
            and(
              eq(users.tenantId, actor.tenantId),
              inArray(users.id, assigneeIds),
            ),
          )
      : Promise.resolve([] as Array<{ id: string; email: string }>),
  ]);
  const descriptionByTicket = new Map<string, string>();
  for (const m of firstMessages) {
    if (!descriptionByTicket.has(m.ticketId))
      descriptionByTicket.set(m.ticketId, m.body);
  }
  const assigneeEmail = new Map(assigneeRows.map((u) => [u.id, u.email]));

  return rows.map((r) => ({
    id: r.ticket.id,
    number: r.ticket.number,
    subject: r.ticket.subject,
    description: descriptionByTicket.get(r.ticket.id) ?? "",
    status: r.ticket.status,
    priority: r.ticket.priority,
    type: r.ticket.type,
    category: r.ticket.category ?? "",
    channel: r.ticket.channel,
    tags: (r.ticket.tags ?? []).join(", "),
    customerId: r.ticket.customerId ?? "",
    customerName: r.customerName ?? "",
    customerEmail: r.customerEmail ?? "",
    customerPhone: "",
    customerCompany: "",
    assigneeId: r.ticket.assigneeId ?? "",
    assigneeName: r.assigneeName ?? "",
    assigneeEmail: r.ticket.assigneeId
      ? (assigneeEmail.get(r.ticket.assigneeId) ?? "")
      : "",
    departmentId: r.ticket.departmentId ?? "",
    departmentName: r.departmentName ?? "",
    groupId: r.ticket.groupId ?? "",
    groupName: r.teamName ?? "",
    satisfactionScore: r.ticket.satisfactionScore ?? "",
    firstResponseAt: iso(r.ticket.firstResponseAt),
    resolvedAt: iso(r.ticket.resolvedAt),
    closedAt: iso(r.ticket.closedAt),
    dueAt: iso(r.ticket.dueAt),
    createdAt: iso(r.ticket.createdAt),
    updatedAt: iso(r.ticket.updatedAt),
  }));
}

async function exportKbRows(
  actor: Actor,
  filters: ExportFilters,
): Promise<Array<Record<string, unknown>>> {
  const conditions = [eq(kbArticles.tenantId, actor.tenantId)];
  if (filters.published === "true")
    conditions.push(eq(kbArticles.published, true));
  if (filters.published === "false")
    conditions.push(eq(kbArticles.published, false));
  const rows = await db
    .select({ article: kbArticles, categoryName: kbCategories.name })
    .from(kbArticles)
    .leftJoin(kbCategories, eq(kbArticles.categoryId, kbCategories.id))
    .where(and(...conditions))
    .orderBy(desc(kbArticles.updatedAt))
    .limit(EXPORT_MAX_ROWS);
  const search = filters.search?.trim().toLowerCase() ?? "";
  return rows
    .map(({ article, categoryName }) => ({
      id: article.id,
      title: article.title,
      slug: article.slug,
      body: article.body,
      category: article.category ?? "",
      categoryName: categoryName ?? "",
      published: article.published,
      viewCount: article.viewCount,
      createdAt: iso(article.createdAt),
      updatedAt: iso(article.updatedAt),
    }))
    .filter((r) => {
      if (!search) return true;
      return [r.title, r.slug, r.category, r.categoryName].some((v) =>
        String(v ?? "")
          .toLowerCase()
          .includes(search),
      );
    });
}

export type ExportResult = {
  filename: string;
  mime: string;
  content: string;
  total: number;
  job: TransferJobView;
};

export async function exportEntity(
  actor: Actor,
  entity: DataEntity,
  format: DataFormat,
  filters: ExportFilters = {},
): Promise<ExportResult> {
  const def = DATA_ENTITY_DEFS[entity];
  if (!hasPermission(actor, def.viewPermission)) {
    throw new ServiceError(403, `Missing permission: ${def.viewPermission}`);
  }
  if (!hasPermission(actor, "data.export")) {
    throw new ServiceError(403, "Missing permission: data.export");
  }

  let rows: Array<Record<string, unknown>>;
  if (entity === "customers") rows = await exportCustomerRows(actor, filters);
  else if (entity === "tickets") rows = await exportTicketRows(actor, filters);
  else rows = await exportKbRows(actor, filters);

  const content = serializeExport(entity, rows, format);
  const filename = exportFilename(entity, format);
  const [job] = await db
    .insert(dataTransferJobs)
    .values({
      tenantId: actor.tenantId,
      kind: "export",
      entity,
      format,
      filename,
      status: "completed",
      totalRows: rows.length,
      filters: filters as Record<string, unknown>,
      createdBy: actor.userId,
    })
    .returning();

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "data.exported",
    entityType: "data_transfer",
    entityId: job.id,
    details: { entity, format, total: rows.length, filters },
  });

  return {
    filename,
    mime:
      format === "json"
        ? "application/json; charset=utf-8"
        : "text/csv; charset=utf-8",
    content,
    total: rows.length,
    job: serializeJob(job),
  };
}

export function getImportTemplate(entity: DataEntity): {
  filename: string;
  content: string;
} {
  return {
    filename: `desknaija-${entity.replace(/_/g, "-")}-template.csv`,
    content: templateCsv(entity),
  };
}

/* -------------------------------------------------------------------------- */
/* Import                                                                     */
/* -------------------------------------------------------------------------- */

export type ImportSummary = {
  entity: DataEntity;
  total: number;
  created: number;
  updated: number;
  skipped: number;
  errors: ImportRowError[];
  status: "completed" | "partial" | "failed";
  job: TransferJobView;
};

function importStatus(
  created: number,
  updated: number,
  skipped: number,
): ImportSummary["status"] {
  if (skipped === 0) return "completed";
  if (created + updated > 0) return "partial";
  return "failed";
}

async function applyCustomerRows(
  actor: Actor,
  rows: CustomerImportRow[],
  errors: ImportRowError[],
) {
  const emails = Array.from(new Set(rows.map((r) => r.email).filter(Boolean)));
  const existingRows = emails.length
    ? await db
        .select({
          id: customers.id,
          email: customers.email,
          metadata: customers.metadata,
        })
        .from(customers)
        .where(
          and(
            eq(customers.tenantId, actor.tenantId),
            inArray(customers.email, emails),
          ),
        )
    : [];
  const existingByEmail = new Map(existingRows.map((r) => [r.email!, r]));
  let created = 0;
  let updated = 0;

  for (const row of rows) {
    const cleanedProfile: Record<string, string> = {};
    for (const [key, value] of Object.entries(row.profile)) {
      if (value) cleanedProfile[key] = value;
    }
    const existing = row.email ? existingByEmail.get(row.email) : undefined;
    try {
      if (existing) {
        const existingMeta = (existing.metadata ?? {}) as Record<
          string,
          unknown
        >;
        const existingProfile = (existingMeta.profile ?? {}) as Record<
          string,
          unknown
        >;
        const patch: Partial<typeof customers.$inferInsert> = {
          name: row.name,
          updatedAt: new Date(),
        };
        if (row.phone) patch.phone = row.phone;
        if (row.company) patch.company = row.company;
        if (Object.keys(cleanedProfile).length > 0) {
          patch.metadata = {
            ...existingMeta,
            profile: { ...existingProfile, ...cleanedProfile },
          };
        }
        await db
          .update(customers)
          .set(patch)
          .where(
            and(
              eq(customers.id, existing.id),
              eq(customers.tenantId, actor.tenantId),
            ),
          );
        updated++;
      } else {
        const metadata: Record<string, unknown> = {};
        if (Object.keys(cleanedProfile).length > 0)
          metadata.profile = cleanedProfile;
        const [inserted] = await db
          .insert(customers)
          .values({
            tenantId: actor.tenantId,
            name: row.name,
            email: row.email || null,
            phone: row.phone || null,
            company: row.company || null,
            metadata,
          })
          .returning({
            id: customers.id,
            email: customers.email,
            metadata: customers.metadata,
          });
        if (row.email) {
          existingByEmail.set(row.email, {
            id: inserted.id,
            email: inserted.email,
            metadata: inserted.metadata,
          });
        }
        created++;
      }
    } catch (e) {
      errors.push({
        row: row.row,
        message:
          (e as { code?: string }).code === "23505"
            ? "Duplicate email in this workspace"
            : "Could not save this row",
      });
    }
  }
  return { created, updated };
}

async function applyTicketRows(
  actor: Actor,
  rows: TicketImportRow[],
  errors: ImportRowError[],
) {
  let created = 0;
  const canClose = hasPermission(actor, "ticket.close");

  // Preload tenant users (assignee lookup) and departments.
  const [userRows, departmentRows] = await Promise.all([
    db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(and(eq(users.tenantId, actor.tenantId), eq(users.isActive, true))),
    db
      .select({
        id: departments.id,
        name: departments.name,
        slug: departments.slug,
      })
      .from(departments)
      .where(
        and(
          eq(departments.tenantId, actor.tenantId),
          eq(departments.isActive, true),
        ),
      ),
  ]);
  const userByEmail = new Map(
    userRows.map((u) => [u.email.toLowerCase(), u.id]),
  );
  const departmentByKey = new Map<string, string>();
  for (const d of departmentRows) {
    departmentByKey.set(d.id.toLowerCase(), d.id);
    departmentByKey.set(d.name.toLowerCase(), d.id);
    departmentByKey.set(d.slug.toLowerCase(), d.id);
  }

  // Preload customers by email so repeated tickets for one customer reuse the row.
  const emails = Array.from(
    new Set(rows.map((r) => r.customerEmail).filter(Boolean)),
  );
  const existingCustomers = emails.length
    ? await db
        .select({
          id: customers.id,
          email: customers.email,
          name: customers.name,
        })
        .from(customers)
        .where(
          and(
            eq(customers.tenantId, actor.tenantId),
            inArray(customers.email, emails),
          ),
        )
    : [];
  const customerByEmail = new Map(
    existingCustomers.map((c) => [c.email!.toLowerCase(), c.id]),
  );

  async function resolveCustomer(
    row: TicketImportRow,
  ): Promise<string | undefined> {
    if (row.customerEmail) {
      const existing = customerByEmail.get(row.customerEmail);
      if (existing) return existing;
    }
    if (!row.customerEmail && !row.customerName && !row.customerPhone)
      return undefined;
    const name =
      row.customerName ||
      row.customerEmail.split("@")[0] ||
      "Imported customer";
    const [inserted] = await db
      .insert(customers)
      .values({
        tenantId: actor.tenantId,
        name: name.slice(0, 200),
        email: row.customerEmail || null,
        phone: row.customerPhone || null,
        company: row.customerCompany || null,
        metadata: {},
      })
      .returning({ id: customers.id, email: customers.email });
    if (inserted.email)
      customerByEmail.set(inserted.email.toLowerCase(), inserted.id);
    return inserted.id;
  }

  for (const row of rows) {
    let assigneeId: string | undefined;
    if (row.assigneeEmail) {
      assigneeId = userByEmail.get(row.assigneeEmail);
      if (!assigneeId) {
        errors.push({
          row: row.row,
          message: `Assignee not found: ${row.assigneeEmail}`,
        });
        continue;
      }
    }
    let departmentId: string | undefined;
    if (row.department) {
      departmentId = departmentByKey.get(row.department.toLowerCase());
      if (!departmentId) {
        errors.push({
          row: row.row,
          message: `Department not found: ${row.department}`,
        });
        continue;
      }
    }
    if ((row.status === "resolved" || row.status === "closed") && !canClose) {
      errors.push({
        row: row.row,
        message:
          "You need ticket.close permission to import resolved or closed tickets",
      });
      continue;
    }
    try {
      const customerId = await resolveCustomer(row);
      const ticket = await createStaffTicket(actor, {
        subject: row.subject,
        body: row.description,
        priority: row.priority,
        type: row.type,
        category: row.category || undefined,
        channel: row.channel,
        tags: row.tags,
        customerId,
        assigneeId,
        departmentId,
        source: "import",
      });
      if (row.status !== "open") {
        await updateStaffTicket(actor, ticket.id, { status: row.status });
      }
      created++;
    } catch (e) {
      errors.push({
        row: row.row,
        message:
          e instanceof ServiceError
            ? e.message
            : "Could not create this ticket",
      });
    }
  }
  return { created, updated: 0 };
}

async function applyKbRows(
  actor: Actor,
  rows: KbImportRow[],
  errors: ImportRowError[],
) {
  const existing = await db
    .select({ id: kbArticles.id, slug: kbArticles.slug })
    .from(kbArticles)
    .where(eq(kbArticles.tenantId, actor.tenantId));
  const bySlug = new Map(existing.map((r) => [r.slug, r.id]));
  let created = 0;
  let updated = 0;

  for (const row of rows) {
    try {
      const base = row.slug || slugify(row.title);
      const existingId = row.slug ? bySlug.get(base) : undefined;
      if (existingId) {
        await db
          .update(kbArticles)
          .set({
            title: row.title,
            body: row.body,
            category: row.category || null,
            published: row.published,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(kbArticles.id, existingId),
              eq(kbArticles.tenantId, actor.tenantId),
            ),
          );
        updated++;
        continue;
      }
      // Generate a unique slug when none was supplied (or the supplied one is new).
      let slug = base.slice(0, 280);
      let n = 2;
      while (bySlug.has(slug)) {
        slug = `${base.slice(0, 270)}-${n++}`;
      }
      const [inserted] = await db
        .insert(kbArticles)
        .values({
          tenantId: actor.tenantId,
          title: row.title,
          slug,
          body: row.body,
          category: row.category || null,
          published: row.published,
          authorId: actor.userId,
        })
        .returning({ id: kbArticles.id });
      bySlug.set(slug, inserted.id);
      created++;
    } catch {
      errors.push({ row: row.row, message: "Could not save this article" });
    }
  }
  return { created, updated };
}

export async function importEntity(
  actor: Actor,
  entity: DataEntity,
  csvText: string,
  filename: string | null,
): Promise<ImportSummary> {
  const def = DATA_ENTITY_DEFS[entity];
  if (!hasPermission(actor, "data.import"))
    throw new ServiceError(403, "Missing permission: data.import");
  if (!hasPermission(actor, def.managePermission)) {
    throw new ServiceError(403, `Missing permission: ${def.managePermission}`);
  }

  const parsed = parseImportRows(entity, csvText);
  const errors: ImportRowError[] = [...parsed.errors];

  // A structural error (empty file, missing header, too many rows) means no
  // rows are returned; record the failed job so the attempt is still visible.
  let created = 0;
  let updated = 0;
  if (parsed.rows.length > 0) {
    const result =
      entity === "customers"
        ? await applyCustomerRows(
            actor,
            parsed.rows as CustomerImportRow[],
            errors,
          )
        : entity === "tickets"
          ? await applyTicketRows(
              actor,
              parsed.rows as TicketImportRow[],
              errors,
            )
          : await applyKbRows(actor, parsed.rows as KbImportRow[], errors);
    created = result.created;
    updated = result.updated;
  }
  const total = parsed.totalRows;
  const skipped = Math.max(errors.length, total - created - updated);
  const status = importStatus(created, updated, skipped);
  const cappedErrors = errors.slice(0, 200);

  const [job] = await db
    .insert(dataTransferJobs)
    .values({
      tenantId: actor.tenantId,
      kind: "import",
      entity,
      format: "csv",
      filename: filename?.slice(0, 255) ?? null,
      status,
      totalRows: total,
      createdRows: created,
      updatedRows: updated,
      skippedRows: skipped,
      errors: cappedErrors,
      createdBy: actor.userId,
    })
    .returning();

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "data.imported",
    entityType: "data_transfer",
    entityId: job.id,
    details: { entity, total, created, updated, skipped, filename },
  });

  return {
    entity,
    total,
    created,
    updated,
    skipped,
    errors: cappedErrors,
    status,
    job: serializeJob(job),
  };
}
