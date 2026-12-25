import { NextResponse } from "next/server";
import { resolveTenantId, DEFAULT_TENANT_SLUG } from "@/lib/tenants";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { listActiveChatFlows } from "@/lib/services/chat-flows";
import {
  normalizeI18nSettings,
  pickWidgetLocale,
  resolveWidgetStrings,
  widgetLocaleMeta,
} from "@/lib/widget-i18n";

/**
 * Public endpoint: the widget fetches its appearance/behaviour config.
 * Values come from tenant settings (settings.widget) with env overrides.
 * Nothing sensitive is returned. Includes active guided flows and resolved
 * localisation strings for the visitor's locale.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const tenantRef =
    req.headers.get("x-desknija-tenant") ??
    url.searchParams.get("tenant") ??
    DEFAULT_TENANT_SLUG;
  const tenantId = await resolveTenantId(tenantRef);
  if (!tenantId)
    return NextResponse.json({ error: "Unknown tenant" }, { status: 400 });

  const [tenant] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  const widget = ((
    tenant?.settings as { widget?: Record<string, unknown> } | null
  )?.widget ?? {}) as Record<string, unknown>;

  const i18n = normalizeI18nSettings({
    defaultLocale:
      typeof widget.defaultLocale === "string"
        ? widget.defaultLocale
        : undefined,
    enabledLocales: Array.isArray(widget.enabledLocales)
      ? (widget.enabledLocales as string[])
      : undefined,
    translations:
      (widget.translations as
        Record<string, Record<string, string>> | undefined) ?? undefined,
  });
  const locale = pickWidgetLocale({
    requested: url.searchParams.get("lang"),
    acceptLanguage: req.headers.get("accept-language"),
    i18n,
  });
  const strings = resolveWidgetStrings(locale, i18n);
  const meta = widgetLocaleMeta(locale);

  let flows: Array<{
    id: string;
    name: string;
    description: string | null;
    welcomeMessage: string | null;
    nodes: unknown;
  }> = [];
  try {
    const rows = await listActiveChatFlows(tenantId);
    flows = rows.map((f) => ({
      id: f.id,
      name: f.name,
      description: f.description,
      welcomeMessage: f.welcomeMessage,
      nodes: f.nodes,
    }));
  } catch {
    flows = [];
  }

  const config = {
    theme: widget.theme ?? process.env.WIDGET_THEME ?? "auto", // light | dark | auto
    position: widget.position ?? process.env.WIDGET_POSITION ?? "bottom-right", // bottom-right | bottom-left | top-right | left-sidebar
    title:
      typeof widget.title === "string" && widget.title.trim()
        ? widget.title.trim()
        : strings.title,
    greeting:
      typeof widget.greeting === "string" && widget.greeting.trim()
        ? widget.greeting.trim()
        : strings.greeting,
    offlineMessage:
      typeof widget.offlineMessage === "string" && widget.offlineMessage.trim()
        ? widget.offlineMessage.trim()
        : strings.offline,
    accentColor:
      widget.accentColor ??
      (typeof widget.primary === "string" ? widget.primary : null),
    primary: widget.primary ?? null,
    proactiveEnabled: widget.proactiveEnabled ?? true,
    prechatFields: widget.prechatFields ?? ["name", "email"],
    locale,
    dir: meta.dir,
    defaultLocale: i18n.defaultLocale,
    enabledLocales: i18n.enabledLocales,
    strings,
    flows,
  };

  return NextResponse.json({ config });
}
