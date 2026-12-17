import { NextResponse } from "next/server";
import { guardTenantPermission, readJson } from "@/lib/authz/http";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { getSettings } from "@/lib/settings";
import { writeAudit } from "@/lib/audit";
import { FEATURE_FLAGS, type FeatureFlag } from "@/lib/features";
import { z } from "zod";

const schema = z.object({
  name: z.string().min(2).max(200).optional(),
  businessHours: z
    .object({
      days: z.array(z.number().int().min(0).max(6)),
      start: z.string().regex(/^\d{2}:\d{2}$/),
      end: z.string().regex(/^\d{2}:\d{2}$/),
    })
    .optional(),
  holidays: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), name: z.string().min(1).max(100) })).optional(),
  portal: z
    .object({ welcome: z.string().max(500).optional(), supportEmail: z.string().email().optional().or(z.literal("")) })
    .optional(),
  /** Phase 1a: SLA monitor behaviour. */
  sla: z
    .object({
      warningsEnabled: z.boolean().optional(),
      atRiskPercent: z.number().min(0.05).max(1).optional(),
      escalateToManagers: z.boolean().optional(),
    })
    .optional(),
  /** Per-tenant feature flags (kill switches). */
  features: z.record(z.boolean()).optional(),
});

export async function PATCH(req: Request) {
  const guard = await guardTenantPermission("settings.manage");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const parsed = schema.safeParse(await readJson(req));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, actor.tenantId)).limit(1);
  if (!tenant) return NextResponse.json({ error: "Workspace not found" }, { status: 404 });

  const current = getSettings(tenant.settings);
  const { name, businessHours, holidays, portal, sla, features } = parsed.data;

  let nextFeatures = { ...((tenant.settings as any)?.features ?? {}) };
  if (features) {
    for (const [flag, enabled] of Object.entries(features)) {
      if (!(flag in FEATURE_FLAGS)) return NextResponse.json({ error: `Unknown feature flag: ${flag}` }, { status: 400 });
      nextFeatures[flag as FeatureFlag] = enabled;
    }
  }

  const nextSettings = {
    ...((tenant.settings as Record<string, unknown>) ?? {}),
    ...(businessHours ? { businessHours } : {}),
    ...(holidays ? { holidays } : {}),
    ...(portal ? { portal: { ...current.portal, ...portal } } : {}),
    ...(sla ? { sla: { ...current.sla, ...sla } } : {}),
    ...(features ? { features: nextFeatures } : {}),
  };

  await db
    .update(tenants)
    .set({ ...(name ? { name } : {}), settings: nextSettings, updatedAt: new Date() })
    .where(eq(tenants.id, tenant.id));

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action: features ? "settings.features.updated" : "settings.updated",
    entityType: "tenant",
    entityId: tenant.id,
    details: { name: name ?? undefined, features: features ?? undefined, businessHoursChanged: Boolean(businessHours), holidaysChanged: Boolean(holidays), portalChanged: Boolean(portal), slaChanged: Boolean(sla) },
  });

  return NextResponse.json({ ok: true, features: nextFeatures });
}
