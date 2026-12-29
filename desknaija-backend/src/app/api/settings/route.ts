import { NextResponse } from "next/server";
import { guardTenantPermission, readJson } from "@/lib/authz/http";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { getSettings } from "@/lib/settings";
import { mergeWhatsAppSettings } from "@/lib/channels/whatsapp-settings";
import { writeAudit } from "@/lib/audit";
import { FEATURE_FLAGS, type FeatureFlag } from "@/lib/features";
import {
  MAX_LOGO_DATA_URL_LENGTH,
  isSafeBrandLogo,
} from "@/lib/portal-shared";
import { z } from "zod";

const trimmedEmail = z.preprocess(
  (v) => (typeof v === "string" ? v.trim().toLowerCase() : v),
  z.union([z.literal(""), z.string().max(320).email()]),
);
const trimmedText = z.preprocess(
  (v) => (typeof v === "string" ? v.trim() : v),
  z.string().max(120),
);
const trimmedTextMax = (max: number) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.trim() : v),
    z.string().max(max),
  );
const optionalLogoUrl = z.preprocess(
  (v) => (typeof v === "string" ? v.trim() : v),
  z.union([
    z.literal(""),
    z
      .string()
      .max(MAX_LOGO_DATA_URL_LENGTH)
      .refine(
        (v) => isSafeBrandLogo(v),
        "Use an http(s) URL, a path starting with /, or upload an image",
      ),
  ]),
);
const optionalAccentColor = z.preprocess(
  (v) => (typeof v === "string" ? v.trim() : v),
  z.union([
    z.literal(""),
    z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a hex colour such as #4c1d95"),
  ]),
);

const schema = z.object({
  name: z.string().min(2).max(200).optional(),
  businessHours: z
    .object({
      days: z.array(z.number().int().min(0).max(6)),
      start: z.string().regex(/^\d{2}:\d{2}$/),
      end: z.string().regex(/^\d{2}:\d{2}$/),
    })
    .optional(),
  holidays: z
    .array(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        name: z.string().min(1).max(100),
      }),
    )
    .optional(),
  portal: z
    .object({
      welcome: trimmedTextMax(500).optional(),
      supportEmail: trimmedEmail.optional(),
      /** Customer portal branding. */
      brandName: trimmedText.optional(),
      tagline: trimmedTextMax(200).optional(),
      logoUrl: optionalLogoUrl.optional(),
      accentColor: optionalAccentColor.optional(),
    })
    .optional(),
  /** SLA monitor behaviour. */
  sla: z
    .object({
      warningsEnabled: z.boolean().optional(),
      atRiskPercent: z.number().min(0.05).max(1).optional(),
      escalateToManagers: z.boolean().optional(),
    })
    .optional(),
  /** Per-tenant feature flags (kill switches). */
  features: z.record(z.boolean()).optional(),
  /** Outbound email: sender identity and notification switches. */
  email: z
    .object({
      fromName: trimmedText.optional(),
      fromEmail: trimmedEmail.optional(),
      notifications: z
        .object({
          enabled: z.boolean().optional(),
          replies: z.boolean().optional(),
          acknowledgements: z.boolean().optional(),
          csat: z.boolean().optional(),
          agentNotifications: z.boolean().optional(),
        })
        .optional(),
    })
    .optional(),
  /** live chat widget appearance/behaviour. */
  widget: z
    .object({
      title: z.string().max(80).optional(),
      greeting: z.string().max(300).optional(),
      offlineMessage: z.string().max(300).optional(),
      accentColor: z
        .string()
        .regex(/^#[0-9a-fA-F]{6}$/, "Use a hex colour such as #4c1d95")
        .or(z.literal(""))
        .optional(),
      theme: z.enum(["light", "dark", "auto"]).optional(),
      position: z.enum(["bottom-right", "bottom-left", "top-right"]).optional(),
      proactiveEnabled: z.boolean().optional(),
      defaultLocale: z.string().max(12).optional(),
      enabledLocales: z.array(z.string().max(12)).max(20).optional(),
      translations: z
        .record(
          z.string().max(12),
          z.record(z.string().max(60), z.string().max(500)),
        )
        .optional(),
    })
    .optional(),
  /** WhatsApp service desk routing, business hours and after-hours reply. */
  whatsapp: z
    .object({
      assignment: z.enum(["manual", "round_robin"]).optional(),
      businessHours: z
        .object({
          days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
          start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
          end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
          timezone: z.string().min(1).max(80).optional(),
        })
        .optional(),
      afterHoursMessage: z.string().max(600).nullable().optional(),
      afterHoursAutoReply: z.boolean().optional(),
      /** Phase 5: bot triage menu. */
      bot: z
        .object({
          enabled: z.boolean().optional(),
          menu: z
            .array(
              z.object({
                key: z.string().min(1).max(20),
                label: z.string().min(1).max(80),
              }),
            )
            .max(9)
            .optional(),
          handoverKeywords: z.array(z.string().min(1).max(40)).max(9).optional(),
          unrecognizedLimit: z.number().int().min(1).max(5).optional(),
        })
        .optional(),
      /** Phase 5: data retention (months after resolution). */
      retention: z
        .object({
          months: z.number().int().min(1).max(120).optional(),
        })
        .optional(),
    })
    .optional(),
});

export async function GET() {
  const guard = await guardTenantPermission("settings.view");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;
  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, actor.tenantId))
    .limit(1);
  if (!tenant)
    return NextResponse.json({ error: "Workspace not found" }, { status: 404 });

  const settings = getSettings(tenant.settings);
  return NextResponse.json({
    name: tenant.name,
    slug: tenant.slug,
    plan: tenant.plan,
    settings: {
      businessHours: settings.businessHours,
      holidays: settings.holidays,
      portal: settings.portal ?? {},
      sla: settings.sla,
      widget: settings.widget ?? {},
      email: settings.email,
      whatsapp: settings.whatsapp,
      features:
        (tenant.settings as { features?: Record<string, unknown> } | null)
          ?.features ?? {},
    },
  });
}

export async function PATCH(req: Request) {
  const guard = await guardTenantPermission("settings.manage");
  if (!guard.ok) return guard.response;
  const actor = guard.actor;

  const parsed = schema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, actor.tenantId))
    .limit(1);
  if (!tenant)
    return NextResponse.json({ error: "Workspace not found" }, { status: 404 });

  const current = getSettings(tenant.settings);
  const {
    name,
    businessHours,
    holidays,
    portal,
    sla,
    features,
    widget,
    email,
    whatsapp,
  } = parsed.data;

  let nextEmail: Record<string, unknown> | null = null;
  if (email) {
    const cur = current.email;
    const n = email.notifications ?? {};
    const notifications = {
      enabled: n.enabled ?? cur.notifications.enabled,
      replies: n.replies ?? cur.notifications.replies,
      acknowledgements:
        n.acknowledgements ?? cur.notifications.acknowledgements,
      csat: n.csat ?? cur.notifications.csat,
      agentNotifications:
        n.agentNotifications ?? cur.notifications.agentNotifications,
    };
    const fromName =
      email.fromName !== undefined
        ? email.fromName.trim()
        : (cur.fromName ?? "");
    const fromEmail =
      email.fromEmail !== undefined
        ? email.fromEmail.trim().toLowerCase()
        : (cur.fromEmail ?? "");
    nextEmail = {
      ...(fromName ? { fromName } : {}),
      ...(fromEmail ? { fromEmail } : {}),
      notifications,
    };
  }

  let nextFeatures = { ...((tenant.settings as any)?.features ?? {}) };
  if (features) {
    for (const [flag, enabled] of Object.entries(features)) {
      if (!(flag in FEATURE_FLAGS))
        return NextResponse.json(
          { error: `Unknown feature flag: ${flag}` },
          { status: 400 },
        );
      nextFeatures[flag as FeatureFlag] = enabled;
    }
  }

  const currentWidget =
    (tenant.settings as { widget?: Record<string, unknown> } | null)?.widget ??
    {};
  const nextWidget = widget
    ? {
        ...currentWidget,
        ...widget,
        accentColor:
          widget.accentColor === ""
            ? null
            : (widget.accentColor ?? currentWidget.accentColor ?? null),
      }
    : null;

  // Portal branding: merge provided fields with normalised saved values.
  let nextPortal: Record<string, unknown> | null = null;
  if (portal) {
    nextPortal = { ...current.portal };
    for (const key of [
      "welcome",
      "supportEmail",
      "brandName",
      "tagline",
      "logoUrl",
    ] as const) {
      if (portal[key] !== undefined) nextPortal[key] = portal[key];
    }
    if (portal.accentColor !== undefined) {
      nextPortal.accentColor =
        portal.accentColor === "" ? null : portal.accentColor.toLowerCase();
    }
  }

  const nextWhatsApp = whatsapp
    ? mergeWhatsAppSettings(current.whatsapp, whatsapp)
    : null;

  const nextSettings = {
    ...((tenant.settings as Record<string, unknown>) ?? {}),
    ...(nextWhatsApp ? { whatsapp: nextWhatsApp } : {}),
    ...(businessHours ? { businessHours } : {}),
    ...(holidays ? { holidays } : {}),
    ...(nextPortal ? { portal: nextPortal } : {}),
    ...(sla ? { sla: { ...current.sla, ...sla } } : {}),
    ...(features ? { features: nextFeatures } : {}),
    ...(nextWidget ? { widget: nextWidget } : {}),
    ...(nextEmail ? { email: nextEmail } : {}),
  };

  await db
    .update(tenants)
    .set({
      ...(name ? { name } : {}),
      settings: nextSettings,
      updatedAt: new Date(),
    })
    .where(eq(tenants.id, tenant.id));

  const action = whatsapp
    ? "settings.whatsapp.updated"
    : features
    ? "settings.features.updated"
    : widget
      ? "settings.widget.updated"
      : email
        ? "settings.email.updated"
        : portal
          ? "settings.portal.updated"
          : "settings.updated";

  await writeAudit({
    tenantId: actor.tenantId,
    actorId: actor.userId,
    actorName: actor.name,
    action,
    entityType: "tenant",
    entityId: tenant.id,
    details: {
      name: name ?? undefined,
      features: features ?? undefined,
      widget: widget ?? undefined,
      email: nextEmail ?? undefined,
      portal: portal ?? undefined,
      whatsappChanged: Boolean(nextWhatsApp),
      whatsapp: nextWhatsApp ?? undefined,
      businessHoursChanged: Boolean(businessHours),
      holidaysChanged: Boolean(holidays),
      portalChanged: Boolean(portal),
      slaChanged: Boolean(sla),
    },
  });

  return NextResponse.json({
    ok: true,
    features: nextFeatures,
    email: getSettings(nextSettings).email,
    whatsapp: getSettings(nextSettings).whatsapp,
    portal: getSettings(nextSettings).portal,
  });
}

