import { NextResponse } from "next/server";
import { resolveTenantId, DEFAULT_TENANT_SLUG } from "@/lib/tenants";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

/**
 * Public endpoint: the widget fetches its appearance/behaviour config.
 * Values come from tenant settings (settings.widget) with env overrides.
 * Nothing sensitive is returned.
 */
export async function GET(req: Request) {
  const tenantId = await resolveTenantId(req.headers.get("x-desknija-tenant") ?? DEFAULT_TENANT_SLUG);
  if (!tenantId) return NextResponse.json({ error: "Unknown tenant" }, { status: 400 });

  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  const widget = ((tenant?.settings as { widget?: Record<string, unknown> } | null)?.widget ?? {}) as Record<string, unknown>;

  const config = {
    theme: widget.theme ?? process.env.WIDGET_THEME ?? "auto", // light | dark | auto
    position: widget.position ?? process.env.WIDGET_POSITION ?? "bottom-right", // bottom-right | bottom-left | top-right | left-sidebar
    title: widget.title ?? "Chat with us",
    greeting: widget.greeting ?? "Hi! How can we help?",
    offlineMessage: widget.offlineMessage ?? "We're offline right now. Leave a message and we'll get back to you.",
    accentColor: widget.accentColor ?? (typeof widget.primary === "string" ? widget.primary : null),
    primary: widget.primary ?? null,
    proactiveEnabled: widget.proactiveEnabled ?? true,
    prechatFields: widget.prechatFields ?? ["name", "email"],
  };

  return NextResponse.json({ config });
}
