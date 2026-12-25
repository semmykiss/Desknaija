import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  deleteWebForm,
  getWebForm,
  updateWebForm,
} from "@/lib/services/web-forms";
import { z } from "zod";

const patchSchema = z.object({
  name: z.string().trim().min(2).max(150).optional(),
  slug: z.string().trim().max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  fields: z.array(z.unknown()).optional(),
  settings: z.record(z.unknown()).optional(),
  isActive: z.boolean().optional(),
});

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  const guard = await guardPermission("form.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    const form = await getWebForm(guard.actor.tenantId, id);
    if (!form)
      return NextResponse.json({ error: "Form not found" }, { status: 404 });
    return NextResponse.json({ form });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  const guard = await guardPermission("form.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const parsed = patchSchema.safeParse(await readJson(req));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const form = await updateWebForm(
      guard.actor.tenantId,
      { userId: guard.actor.userId, name: guard.actor.name },
      id,
      parsed.data,
    );
    return NextResponse.json({ form });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  const guard = await guardPermission("form.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    await deleteWebForm(
      guard.actor.tenantId,
      { userId: guard.actor.userId, name: guard.actor.name },
      id,
    );
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
