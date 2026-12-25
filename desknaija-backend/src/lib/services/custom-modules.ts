/**
 * Workspace Studio - custom modules service.
 *
 * Modules are tenant-defined registers (e.g. Patients, Properties, Orders)
 * with an admin-editable field schema. Records are scoped to the tenant and
 * optionally linked to a customer and/or ticket. All access is permissioned:
 * `customize.manage` for module design, `record.view` / `record.manage` for
 * records (both seeded to appropriate roles by migration 0027).
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  customModuleRecords,
  customModules,
  customers,
  tickets,
  type CustomModule,
  type CustomModuleRecord,
} from "@/lib/db/schema";
import { hasPermission, type Actor } from "@/lib/authz/policy";
import { isUuid } from "@/lib/authz/actor";
import { ServiceError } from "./errors";
import { slugifyKey } from "@/lib/industry-presets";
import { validateModuleFields, validateRecordData } from "@/lib/custom-modules";
import { writeAudit } from "@/lib/audit";

export type CustomModuleView = CustomModule & { recordCount: number };
export type CustomModuleRecordView = CustomModuleRecord & {
  customerName: string | null;
  ticketNumber: number | null;
};

function requireView(actor: Actor): void {
  if (
    !hasPermission(actor, "record.view") &&
    !hasPermission(actor, "customize.manage")
  ) {
    throw new ServiceError(403, "Missing permission: record.view");
  }
}

function requireManageModules(actor: Actor): void {
  if (!hasPermission(actor, "customize.manage"))
    throw new ServiceError(403, "Missing permission: customize.manage");
}

function requireManageRecords(actor: Actor): void {
  if (!hasPermission(actor, "record.manage"))
    throw new ServiceError(403, "Missing permission: record.manage");
}

function cleanModuleName(raw: unknown): string {
  const name = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (name.length < 2)
    throw new ServiceError(400, "Module name must be at least 2 characters");
  if (name.length > 100)
    throw new ServiceError(400, "Module name is too long (max 100 characters)");
  return name;
}

function cleanDescription(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string")
    throw new ServiceError(400, "Description must be text");
  const d = raw.trim();
  if (d.length > 500)
    throw new ServiceError(400, "Description is too long (max 500 characters)");
  return d || null;
}

function cleanIcon(raw: unknown, fallback = "database"): string {
  if (raw === null || raw === undefined || raw === "") return fallback;
  if (typeof raw !== "string") throw new ServiceError(400, "Icon is invalid");
  const icon = raw.trim().toLowerCase().slice(0, 40);
  return /^[a-z0-9-]+$/.test(icon) ? icon : fallback;
}

function cleanPosition(raw: unknown, fallback = 0): number {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n))
    throw new ServiceError(400, "Position must be a number");
  return Math.trunc(n);
}

async function getModuleRow(
  tenantId: string,
  moduleId: string,
): Promise<CustomModule> {
  if (!isUuid(moduleId)) throw new ServiceError(404, "Module not found");
  const [module] = await db
    .select()
    .from(customModules)
    .where(
      and(eq(customModules.id, moduleId), eq(customModules.tenantId, tenantId)),
    )
    .limit(1);
  if (!module) throw new ServiceError(404, "Module not found");
  return module;
}

/** List modules (active only for record-only viewers) with record counts. */
export async function listCustomModules(
  actor: Actor,
): Promise<CustomModuleView[]> {
  requireView(actor);
  const canManage = hasPermission(actor, "customize.manage");
  const rows = await db
    .select()
    .from(customModules)
    .where(eq(customModules.tenantId, actor.tenantId))
    .orderBy(asc(customModules.position), asc(customModules.name));
  const visible = canManage ? rows : rows.filter((m) => m.isActive);
  const counts = await db
    .select({
      moduleId: customModuleRecords.moduleId,
      total: sql<number>`count(*)::int`,
    })
    .from(customModuleRecords)
    .where(eq(customModuleRecords.tenantId, actor.tenantId))
    .groupBy(customModuleRecords.moduleId);
  const countMap = new Map(counts.map((c) => [c.moduleId, Number(c.total)]));
  return visible.map((m) => ({ ...m, recordCount: countMap.get(m.id) ?? 0 }));
}

/** Create a module definition. */
export async function createCustomModule(
  actor: Actor,
  input: Record<string, unknown>,
): Promise<CustomModuleView> {
  requireManageModules(actor);
  const name = cleanModuleName(input.name);
  const description = cleanDescription(input.description ?? null);
  const icon = cleanIcon(input.icon);
  const position = cleanPosition(input.position, 0);
  const fieldsResult = validateModuleFields(input.fields ?? []);
  if (!fieldsResult.ok) throw new ServiceError(400, fieldsResult.error);

  const slug = slugifyKey(name, 80);
  const [clash] = await db
    .select({ id: customModules.id })
    .from(customModules)
    .where(
      and(
        eq(customModules.tenantId, actor.tenantId),
        eq(customModules.slug, slug),
      ),
    )
    .limit(1);
  if (clash)
    throw new ServiceError(409, "A module with this name already exists");

  const [row] = await db
    .insert(customModules)
    .values({
      tenantId: actor.tenantId,
      name,
      slug,
      description,
      icon,
      fields: fieldsResult.fields,
      position,
      isActive: input.isActive === false ? false : true,
    })
    .returning();
  if (!row) throw new ServiceError(500, "Could not create module");

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "custom_module.created",
    entityType: "custom_module",
    entityId: row.id,
    details: { name, slug, fieldCount: row.fields.length },
  });
  return { ...row, recordCount: 0 };
}

/** Update a module definition (name, description, icon, fields, active, position). */
export async function updateCustomModule(
  actor: Actor,
  moduleId: string,
  input: Record<string, unknown>,
): Promise<CustomModuleView> {
  requireManageModules(actor);
  const existing = await getModuleRow(actor.tenantId, moduleId);
  const patch: Partial<typeof customModules.$inferInsert> = {
    updatedAt: new Date(),
  };

  if (input.name !== undefined) patch.name = cleanModuleName(input.name);
  if (input.description !== undefined)
    patch.description = cleanDescription(input.description);
  if (input.icon !== undefined)
    patch.icon = cleanIcon(input.icon, existing.icon);
  if (input.position !== undefined)
    patch.position = cleanPosition(input.position, existing.position);
  if (input.isActive !== undefined) {
    if (typeof input.isActive !== "boolean")
      throw new ServiceError(400, "isActive must be true or false");
    patch.isActive = input.isActive;
  }
  if (input.fields !== undefined) {
    const fieldsResult = validateModuleFields(input.fields);
    if (!fieldsResult.ok) throw new ServiceError(400, fieldsResult.error);
    patch.fields = fieldsResult.fields;
  }

  const [row] = await db
    .update(customModules)
    .set(patch)
    .where(eq(customModules.id, existing.id))
    .returning();
  if (!row) throw new ServiceError(404, "Module not found");

  const [count] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(customModuleRecords)
    .where(eq(customModuleRecords.moduleId, row.id));

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "custom_module.updated",
    entityType: "custom_module",
    entityId: row.id,
    details: { name: row.name, fieldCount: row.fields.length },
  });
  return { ...row, recordCount: Number(count?.total ?? 0) };
}

/** Delete a module and (by cascade) all of its records. */
export async function deleteCustomModule(
  actor: Actor,
  moduleId: string,
): Promise<void> {
  requireManageModules(actor);
  const existing = await getModuleRow(actor.tenantId, moduleId);
  await db.delete(customModules).where(eq(customModules.id, existing.id));
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "custom_module.deleted",
    entityType: "custom_module",
    entityId: existing.id,
    details: { name: existing.name, slug: existing.slug },
  });
}

async function recordViews(
  tenantId: string,
  rows: CustomModuleRecord[],
): Promise<CustomModuleRecordView[]> {
  const customerIds = [
    ...new Set(
      rows.map((r) => r.customerId).filter((v): v is string => Boolean(v)),
    ),
  ];
  const ticketIds = [
    ...new Set(
      rows.map((r) => r.ticketId).filter((v): v is string => Boolean(v)),
    ),
  ];
  const customerNames = new Map<string, string>();
  const ticketNumbers = new Map<string, number>();

  if (customerIds.length) {
    const cRows = await db
      .select({ id: customers.id, name: customers.name })
      .from(customers)
      .where(
        and(
          eq(customers.tenantId, tenantId),
          inArray(customers.id, customerIds),
        ),
      );
    for (const c of cRows) customerNames.set(c.id, c.name);
  }
  if (ticketIds.length) {
    const tRows = await db
      .select({ id: tickets.id, number: tickets.number })
      .from(tickets)
      .where(
        and(eq(tickets.tenantId, tenantId), inArray(tickets.id, ticketIds)),
      );
    for (const t of tRows) ticketNumbers.set(t.id, t.number);
  }
  return rows.map((r) => ({
    ...r,
    customerName: r.customerId
      ? (customerNames.get(r.customerId) ?? null)
      : null,
    ticketNumber: r.ticketId ? (ticketNumbers.get(r.ticketId) ?? null) : null,
  }));
}

async function loadRecordView(
  tenantId: string,
  recordId: string,
): Promise<CustomModuleRecordView> {
  const [record] = await db
    .select()
    .from(customModuleRecords)
    .where(eq(customModuleRecords.id, recordId))
    .limit(1);
  if (!record) throw new ServiceError(404, "Record not found");
  const [view] = await recordViews(tenantId, [record]);
  return view!;
}

/** Fetch a module and its records. */
export async function listCustomModuleRecords(
  actor: Actor,
  moduleId: string,
  limit = 100,
): Promise<{ module: CustomModule; records: CustomModuleRecordView[] }> {
  requireView(actor);
  const module = await getModuleRow(actor.tenantId, moduleId);
  const canManage = hasPermission(actor, "customize.manage");
  if (!module.isActive && !canManage)
    throw new ServiceError(404, "Module not found");

  const safeLimit = Math.min(500, Math.max(1, Math.trunc(limit)));
  const rows = await db
    .select()
    .from(customModuleRecords)
    .where(
      and(
        eq(customModuleRecords.tenantId, actor.tenantId),
        eq(customModuleRecords.moduleId, module.id),
      ),
    )
    .orderBy(desc(customModuleRecords.updatedAt))
    .limit(safeLimit);
  return { module, records: await recordViews(actor.tenantId, rows) };
}

function cleanTitle(raw: unknown): string {
  const title = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (!title) throw new ServiceError(400, "Record title is required");
  if (title.length > 300)
    throw new ServiceError(
      400,
      "Record title is too long (max 300 characters)",
    );
  return title;
}

async function cleanOptionalId(
  value: unknown,
  kind: "customer" | "ticket",
  tenantId: string,
): Promise<string | null> {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !isUuid(value))
    throw new ServiceError(400, `Invalid ${kind} id`);
  if (kind === "customer") {
    const [row] = await db
      .select({ id: customers.id })
      .from(customers)
      .where(and(eq(customers.id, value), eq(customers.tenantId, tenantId)))
      .limit(1);
    if (!row) throw new ServiceError(400, "Customer not found");
  } else {
    const [row] = await db
      .select({ id: tickets.id })
      .from(tickets)
      .where(and(eq(tickets.id, value), eq(tickets.tenantId, tenantId)))
      .limit(1);
    if (!row) throw new ServiceError(400, "Ticket not found");
  }
  return value;
}

/** Create a record in a module. */
export async function createCustomModuleRecord(
  actor: Actor,
  moduleId: string,
  input: Record<string, unknown>,
): Promise<CustomModuleRecordView> {
  requireManageRecords(actor);
  const module = await getModuleRow(actor.tenantId, moduleId);
  if (!module.isActive) throw new ServiceError(400, "This module is inactive");
  const title = cleanTitle(input.title);
  const validated = validateRecordData(module.fields, input.data ?? {});
  if (!validated.ok) throw new ServiceError(400, validated.error);
  const customerId = await cleanOptionalId(
    input.customerId,
    "customer",
    actor.tenantId,
  );
  const ticketId = await cleanOptionalId(
    input.ticketId,
    "ticket",
    actor.tenantId,
  );

  const [row] = await db
    .insert(customModuleRecords)
    .values({
      tenantId: actor.tenantId,
      moduleId: module.id,
      title,
      data: validated.data,
      customerId,
      ticketId,
      createdBy: actor.userId,
    })
    .returning();
  if (!row) throw new ServiceError(500, "Could not create record");

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "custom_record.created",
    entityType: "custom_module_record",
    entityId: row.id,
    details: { moduleId: module.id, module: module.name, title },
  });
  return loadRecordView(actor.tenantId, row.id);
}

/** Update a record's title/values/links. */
export async function updateCustomModuleRecord(
  actor: Actor,
  moduleId: string,
  recordId: string,
  input: Record<string, unknown>,
): Promise<CustomModuleRecordView> {
  requireManageRecords(actor);
  const module = await getModuleRow(actor.tenantId, moduleId);
  if (!isUuid(recordId)) throw new ServiceError(404, "Record not found");
  const [existing] = await db
    .select()
    .from(customModuleRecords)
    .where(
      and(
        eq(customModuleRecords.id, recordId),
        eq(customModuleRecords.moduleId, module.id),
        eq(customModuleRecords.tenantId, actor.tenantId),
      ),
    )
    .limit(1);
  if (!existing) throw new ServiceError(404, "Record not found");

  const patch: Partial<typeof customModuleRecords.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (input.title !== undefined) patch.title = cleanTitle(input.title);
  if (input.data !== undefined) {
    const validated = validateRecordData(module.fields, input.data);
    if (!validated.ok) throw new ServiceError(400, validated.error);
    patch.data = validated.data;
  }
  if (input.customerId !== undefined)
    patch.customerId = await cleanOptionalId(
      input.customerId,
      "customer",
      actor.tenantId,
    );
  if (input.ticketId !== undefined)
    patch.ticketId = await cleanOptionalId(
      input.ticketId,
      "ticket",
      actor.tenantId,
    );

  await db
    .update(customModuleRecords)
    .set(patch)
    .where(eq(customModuleRecords.id, existing.id));
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "custom_record.updated",
    entityType: "custom_module_record",
    entityId: existing.id,
    details: { moduleId: module.id, module: module.name },
  });
  return loadRecordView(actor.tenantId, existing.id);
}

/** Delete a record from a module. */
export async function deleteCustomModuleRecord(
  actor: Actor,
  moduleId: string,
  recordId: string,
): Promise<void> {
  requireManageRecords(actor);
  const module = await getModuleRow(actor.tenantId, moduleId);
  if (!isUuid(recordId)) throw new ServiceError(404, "Record not found");
  const [existing] = await db
    .select()
    .from(customModuleRecords)
    .where(
      and(
        eq(customModuleRecords.id, recordId),
        eq(customModuleRecords.moduleId, module.id),
        eq(customModuleRecords.tenantId, actor.tenantId),
      ),
    )
    .limit(1);
  if (!existing) throw new ServiceError(404, "Record not found");
  await db
    .delete(customModuleRecords)
    .where(eq(customModuleRecords.id, existing.id));
  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "custom_record.deleted",
    entityType: "custom_module_record",
    entityId: existing.id,
    details: {
      moduleId: module.id,
      module: module.name,
      title: existing.title,
    },
  });
}

/** Internal helper used by preset application / tests. */
export async function moduleExistsBySlug(
  tenantId: string,
  slug: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: customModules.id })
    .from(customModules)
    .where(
      and(eq(customModules.tenantId, tenantId), eq(customModules.slug, slug)),
    )
    .limit(1);
  return Boolean(row);
}
