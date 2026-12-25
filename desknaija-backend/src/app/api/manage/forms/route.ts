import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { createWebForm, listWebForms } from "@/lib/services/web-forms";
import { z } from "zod";

const createSchema = z.object({
  name: z.string().trim().min(2).max(150),
  slug: z.string().trim().max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  fields: z.array(z.unknown()),
  settings: z.record(z.unknown()).optional(),
  isActive: z.boolean().optional(),
});

export async function GET() {
  const guard = await guardPermission("form.view");
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json({
      forms: await listWebForms(guard.actor.tenantId),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(req: Request) {
  const guard = await guardPermission("form.manage");
  if (!guard.ok) return guard.response;
  const parsed = createSchema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const form = await createWebForm(
      guard.actor.tenantId,
      { userId: guard.actor.userId, name: guard.actor.name },
      parsed.data,
    );
    return NextResponse.json({ form }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
