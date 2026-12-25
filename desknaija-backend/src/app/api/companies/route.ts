import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { createCompany, listCompanies } from "@/lib/services/companies";
import { z } from "zod";

const createSchema = z.object({
  name: z.string().trim().min(2).max(200),
  domain: z.string().trim().max(255).nullable().optional(),
  industry: z.string().trim().max(120).nullable().optional(),
  website: z.string().trim().max(500).nullable().optional(),
  email: z
    .string()
    .trim()
    .email()
    .max(320)
    .nullable()
    .optional()
    .or(z.literal("")),
  phone: z.string().trim().max(50).nullable().optional(),
  address: z.string().trim().max(500).nullable().optional(),
  city: z.string().trim().max(120).nullable().optional(),
  country: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
  isActive: z.boolean().optional(),
});

export async function GET(req: Request) {
  const guard = await guardPermission("company.view");
  if (!guard.ok) return guard.response;
  const sp = new URL(req.url).searchParams;
  try {
    const companies = await listCompanies(guard.actor.tenantId, {
      search: sp.get("search") ?? undefined,
      includeInactive: sp.get("includeInactive") === "1",
    });
    return NextResponse.json({ companies });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(req: Request) {
  const guard = await guardPermission("company.manage");
  if (!guard.ok) return guard.response;
  const parsed = createSchema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const company = await createCompany(
      guard.actor.tenantId,
      { userId: guard.actor.userId, name: guard.actor.name },
      parsed.data,
    );
    return NextResponse.json({ company }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
