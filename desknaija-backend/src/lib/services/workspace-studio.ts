/**
 * Workspace Studio service - terminology + industry pack application.
 *
 * Stored under `tenants.settings.customization`. Applying a pack only adds
 * missing taxonomy/module rows (never overwrites or deletes admin changes)
 * and is safe to run repeatedly.
 */
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  customFields,
  customModules,
  tags,
  tenants,
  ticketTypes,
} from "@/lib/db/schema";
import { hasPermission, hasTenantScope, type Actor } from "@/lib/authz/policy";
import type { CustomFieldType, ModuleFieldDef } from "@/lib/db/schema";
import { ServiceError } from "./errors";
import { writeAudit } from "@/lib/audit";
import {
  getTerminology,
  normalizeTerminology,
  type Terminology,
} from "@/lib/terminology";
import {
  INDUSTRY_PRESETS,
  getIndustryPreset,
  listIndustryPresets,
  presetSummary,
  slugifyKey,
  type IndustryPreset,
} from "@/lib/industry-presets";
import type { CustomizationSettings } from "@/lib/settings";
import { validateModuleFields } from "@/lib/custom-modules";

export type WorkspaceCustomizationView = {
  industry: string | null;
  industryName: string | null;
  terminology: Terminology;
  appliedPresets: Record<string, string>;
};

function requireCustomize(actor: Actor): void {
  if (!hasPermission(actor, "customize.manage"))
    throw new ServiceError(403, "Missing permission: customize.manage");
  if (!hasTenantScope(actor, "customize.manage")) {
    throw new ServiceError(
      403,
      "Permission customize.manage requires tenant scope",
    );
  }
}

function customizationOf(rawSettings: unknown): CustomizationSettings {
  const c = (rawSettings as { customization?: unknown } | null | undefined)
    ?.customization;
  return c && typeof c === "object" && !Array.isArray(c)
    ? (c as CustomizationSettings)
    : {};
}

export function getWorkspaceCustomization(
  rawSettings: unknown,
): WorkspaceCustomizationView {
  const c = customizationOf(rawSettings);
  const industry =
    typeof c.industry === "string" && c.industry ? c.industry : null;
  const preset = getIndustryPreset(industry);
  const applied: Record<string, string> = {};
  if (c.appliedPresets && typeof c.appliedPresets === "object") {
    for (const [k, v] of Object.entries(c.appliedPresets))
      if (typeof v === "string") applied[k] = v;
  }
  return {
    industry,
    industryName: preset?.name ?? null,
    terminology: getTerminology(rawSettings),
    appliedPresets: applied,
  };
}

async function getTenant(tenantId: string) {
  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  if (!tenant) throw new ServiceError(404, "Workspace not found");
  return tenant;
}

/** Update terminology overrides and/or the selected industry label. */
export async function updateWorkspaceCustomization(
  actor: Actor,
  input: { terminology?: unknown; industry?: unknown },
): Promise<WorkspaceCustomizationView> {
  requireCustomize(actor);
  const tenant = await getTenant(actor.tenantId);
  const current = customizationOf(tenant.settings);

  let nextIndustry: string | null | undefined;
  if (input.industry !== undefined) {
    if (input.industry === null || input.industry === "") {
      nextIndustry = null;
    } else if (typeof input.industry === "string") {
      if (!getIndustryPreset(input.industry))
        throw new ServiceError(400, "Unknown industry preset");
      nextIndustry = input.industry;
    } else {
      throw new ServiceError(400, "Industry must be a preset key or null");
    }
  }

  let nextTerminology: Terminology | undefined;
  if (input.terminology !== undefined) {
    if (
      !input.terminology ||
      typeof input.terminology !== "object" ||
      Array.isArray(input.terminology)
    ) {
      throw new ServiceError(400, "Terminology must be an object");
    }
    const merged = {
      ...getTerminology(tenant.settings),
      ...(input.terminology as Record<string, unknown>),
    };
    nextTerminology = normalizeTerminology(merged);
  }

  const nextCustomization: CustomizationSettings = {
    ...current,
    ...(nextIndustry !== undefined ? { industry: nextIndustry } : {}),
    ...(nextTerminology ? { terminology: nextTerminology } : {}),
  };
  const nextSettings = {
    ...(tenant.settings as Record<string, unknown>),
    customization: nextCustomization,
  };

  await db
    .update(tenants)
    .set({ settings: nextSettings, updatedAt: new Date() })
    .where(eq(tenants.id, tenant.id));

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "workspace.customization.updated",
    entityType: "tenant",
    entityId: tenant.id,
    details: {
      ...(nextIndustry !== undefined ? { industry: nextIndustry } : {}),
      terminology: nextTerminology ?? undefined,
    },
  });
  return getWorkspaceCustomization(nextSettings);
}

type SeedCounts = {
  ticketTypes: number;
  customFields: number;
  tags: number;
  modules: number;
};

async function seedPreset(
  tenantId: string,
  preset: IndustryPreset,
): Promise<SeedCounts> {
  const created: SeedCounts = {
    ticketTypes: 0,
    customFields: 0,
    tags: 0,
    modules: 0,
  };

  // 1. Ticket types (slug is unique per tenant).
  const existingTypeSlugs = new Set(
    (
      await db
        .select({ slug: ticketTypes.slug })
        .from(ticketTypes)
        .where(eq(ticketTypes.tenantId, tenantId))
    ).map((r) => r.slug),
  );
  const newTypes = preset.ticketTypes
    .map((t, i) => ({
      ...t,
      slug: slugifyKey(t.slug || t.name, 80),
      position: i,
    }))
    .filter((t) => !existingTypeSlugs.has(t.slug))
    .map((t) => ({
      tenantId,
      name: t.name.slice(0, 100),
      slug: t.slug,
      description: t.description.slice(0, 500),
      color: t.color,
      position: t.position,
      isActive: true,
    }));
  if (newTypes.length) {
    const inserted = await db
      .insert(ticketTypes)
      .values(newTypes)
      .onConflictDoNothing()
      .returning({ id: ticketTypes.id });
    created.ticketTypes = inserted.length;
  }

  // 2. Custom fields (slug is unique per tenant).
  const existingFieldSlugs = new Set(
    (
      await db
        .select({ slug: customFields.slug })
        .from(customFields)
        .where(eq(customFields.tenantId, tenantId))
    ).map((r) => r.slug),
  );
  const newFields: Array<typeof customFields.$inferInsert> = [];
  for (let i = 0; i < preset.customFields.length; i++) {
    const f = preset.customFields[i]!;
    // Stable slug per preset field: an existing slug means it is already seeded.
    const slug = slugifyKey(f.name, 80);
    if (existingFieldSlugs.has(slug)) continue;
    existingFieldSlugs.add(slug);
    newFields.push({
      tenantId,
      name: f.name.slice(0, 120),
      slug,
      fieldType: f.fieldType as CustomFieldType,
      options: f.options ?? [],
      helpText: f.helpText?.slice(0, 500) ?? null,
      isRequired: f.isRequired === true,
      isActive: true,
      position: i,
    });
  }
  if (newFields.length) {
    const inserted = await db
      .insert(customFields)
      .values(newFields)
      .onConflictDoNothing()
      .returning({ id: customFields.id });
    created.customFields = inserted.length;
  }

  // 3. Tags (tenant + name unique).
  const existingTagNames = new Set(
    (
      await db
        .select({ name: tags.name })
        .from(tags)
        .where(eq(tags.tenantId, tenantId))
    ).map((r) => r.name),
  );
  const newTags = preset.tags
    .map((t) => ({ ...t, name: t.name.trim().toLowerCase().slice(0, 100) }))
    .filter((t) => t.name && !existingTagNames.has(t.name))
    .map((t) => ({ tenantId, name: t.name, color: t.color }));
  if (newTags.length) {
    const inserted = await db
      .insert(tags)
      .values(newTags)
      .onConflictDoNothing()
      .returning({ id: tags.id });
    created.tags = inserted.length;
  }

  // 4. Custom modules (tenant + slug unique). Fields re-validated so the DB
  // defs always match the module schema contract.
  const existingModuleSlugs = new Set(
    (
      await db
        .select({ slug: customModules.slug })
        .from(customModules)
        .where(eq(customModules.tenantId, tenantId))
    ).map((r) => r.slug),
  );
  for (let i = 0; i < preset.modules.length; i++) {
    const m = preset.modules[i]!;
    const slug = slugifyKey(m.slug || m.name, 80);
    if (existingModuleSlugs.has(slug)) continue;
    const fieldsResult = validateModuleFields(m.fields as ModuleFieldDef[]);
    if (!fieldsResult.ok)
      throw new ServiceError(
        500,
        `Preset module "${m.name}" is invalid: ${fieldsResult.error}`,
      );
    const inserted = await db
      .insert(customModules)
      .values({
        tenantId,
        name: m.name.slice(0, 100),
        slug,
        description: m.description.slice(0, 500),
        icon: m.icon || "database",
        fields: fieldsResult.fields,
        isActive: true,
        position: i,
      })
      .onConflictDoNothing()
      .returning({ id: customModules.id });
    created.modules += inserted.length;
  }

  return created;
}

/**
 * Apply an industry pack. Seeds missing ticket types, custom fields, tags and
 * custom modules; sets the workspace industry and terminology. Safe to repeat.
 */
export async function applyIndustryPreset(
  actor: Actor,
  key: string,
): Promise<{
  preset: ReturnType<typeof presetSummary>;
  created: SeedCounts;
  customization: WorkspaceCustomizationView;
}> {
  requireCustomize(actor);
  const preset = getIndustryPreset(key);
  if (!preset) throw new ServiceError(404, "Unknown industry preset");

  const tenant = await getTenant(actor.tenantId);
  const current = customizationOf(tenant.settings);
  const created = await seedPreset(tenant.id, preset);

  const switchingPack = current.industry !== preset.key;
  const nextTerminology = switchingPack
    ? normalizeTerminology(preset.terminology)
    : getTerminology(tenant.settings);

  const nextCustomization: CustomizationSettings = {
    ...current,
    industry: preset.key,
    terminology: nextTerminology,
    appliedPresets: {
      ...(current.appliedPresets ?? {}),
      [preset.key]: new Date().toISOString(),
    },
  };
  const nextSettings = {
    ...(tenant.settings as Record<string, unknown>),
    customization: nextCustomization,
  };

  await db
    .update(tenants)
    .set({ settings: nextSettings, updatedAt: new Date() })
    .where(eq(tenants.id, tenant.id));

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: "workspace.industry_preset.applied",
    entityType: "tenant",
    entityId: tenant.id,
    details: { preset: preset.key, created, terminology: nextTerminology },
  });

  return {
    preset: presetSummary(preset),
    created,
    customization: getWorkspaceCustomization(nextSettings),
  };
}

/** All presets with lightweight metadata for the Workspace Studio UI. */
export function workspacePresets() {
  return listIndustryPresets().map((p) => ({
    ...presetSummary(p),
    customFields: p.customFields,
    ticketTypes: p.ticketTypes,
    tags: p.tags,
    modules: p.modules.map((m) => ({
      name: m.name,
      slug: m.slug,
      description: m.description,
      icon: m.icon,
      fieldCount: m.fields.length,
    })),
    terminologyFull: p.terminology,
  }));
}

/** Alias kept for callers that only need the raw preset list. */
export const ALL_INDUSTRY_PRESETS = INDUSTRY_PRESETS;
