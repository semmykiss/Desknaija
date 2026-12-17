import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { getSettings } from "@/lib/settings";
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
  portal: z.object({ welcome: z.string().max(500).optional(), supportEmail: z.string().email().optional().or(z.literal("")) }).optional(),
});

export async function PATCH(req: Request) {
  const session = await getSession();
  if (!session?.user || !["owner", "admin"].includes(session.user.role))
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });

  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, session.user.tenantId)).limit(1);
  if (!tenant) return NextResponse.json({ error: "Workspace not found" }, { status: 404 });

  const current = getSettings(tenant.settings);
  const { name, businessHours, holidays, portal } = parsed.data;

  const nextSettings = {
    ...tenant.settings,
    ...(businessHours ? { businessHours } : {}),
    ...(holidays ? { holidays } : {}),
    ...(portal ? { portal: { ...current.portal, ...portal } } : {}),
  };

  await db
    .update(tenants)
    .set({ ...(name ? { name } : {}), settings: nextSettings, updatedAt: new Date() })
    .where(eq(tenants.id, tenant.id));

  return NextResponse.json({ ok: true });
}
