import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  deactivateCompany,
  getCompany,
  updateCompany,
} from "@/lib/services/companies";
import { z } from "zod";

const patchSchema = z.object({
  name: z.string().trim().min(2).max(200).optional(),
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

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  const guard = await guardPermission("company.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    const data = await getCompany(guard.actor.tenantId, id);
    if (!data)
      return NextResponse.json({ error: "Company not found" }, { status: 404 });
    return NextResponse.json(data);
  } catch (e) {
    return errorResponse(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  const guard = await guardPermission("company.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const parsed = patchSchema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const company = await updateCompany(
      guard.actor.tenantId,
      { userId: guard.actor.userId, name: guard.actor.name },
      id,
      parsed.data,
    );
    return NextResponse.json({ company });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  const guard = await guardPermission("company.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json(
      await deactivateCompany(
        guard.actor.tenantId,
        { userId: guard.actor.userId, name: guard.actor.name },
        id,
      ),
    );
  } catch (e) {
    return errorResponse(e);
  }
}
