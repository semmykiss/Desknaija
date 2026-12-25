import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { tenants, users, slaPolicies, tags } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { hashPassword } from "@/lib/auth/password";
import { z } from "zod";

const signupSchema = z.object({
  company: z.string().min(2).max(200),
  name: z.string().min(2).max(200),
  email: z.string().email(),
  password: z.string().min(8),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = signupSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Please check your details and try again." }, { status: 400 });
    }
    const { company, name, email, password } = parsed.data;
    const normalizedEmail = email.toLowerCase();

    const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, normalizedEmail)).limit(1);
    if (existing.length) {
      return NextResponse.json({ error: "An account with that email already exists." }, { status: 409 });
    }

    const slug = company
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "") + "-" + Math.random().toString(36).slice(2, 6);

    const [tenant] = await db
      .insert(tenants)
      .values({
        name: company,
        slug,
        settings: { features: { rbacV2: true, slaMonitor: true, customFields: true, attachments: true, ticketLinks: true, emailGraph: true, emailInbound: true, whatsapp: true, teams: true, webhooks: true, restApi: true, liveChat: true, callCenter: true } },
      })
      .returning();

    await db.insert(slaPolicies).values({
      tenantId: tenant.id,
      name: "Standard support",
      firstResponseMinutes: 60,
      resolutionMinutes: 1440,
      businessHoursOnly: true,
      isDefault: true,
    });

    await db.insert(tags).values([
      { tenantId: tenant.id, name: "billing", color: "#f59e0b" },
      { tenantId: tenant.id, name: "technical", color: "#6366f1" },
      { tenantId: tenant.id, name: "account", color: "#10b981" },
      { tenantId: tenant.id, name: "feedback", color: "#ec4899" },
    ]);

    const [owner] = await db
      .insert(users)
      .values({
        tenantId: tenant.id,
        name,
        email: normalizedEmail,
        passwordHash: await hashPassword(password),
        role: "owner",
        emailVerified: new Date(),
      })
      .returning({ id: users.id });

    // Provision the Phase 0 RBAC defaults: General department, system roles and
    // the owner's tenant_admin assignment.
    const { provisionTenantRbac } = await import("@/lib/services/rbac");
    const { writeAudit } = await import("@/lib/audit");
    await provisionTenantRbac(tenant.id, owner.id);

    await writeAudit({
      tenantId: tenant.id,
      actorId: owner.id,
      actorName: name,
      action: "tenant.created",
      entityType: "tenant",
      entityId: tenant.id,
      details: { slug, ownerEmail: normalizedEmail },
    });

    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (err) {
    console.error("Signup error", err);
    return NextResponse.json({ error: "Could not create workspace. Check your database connection." }, { status: 500 });
  }
}
