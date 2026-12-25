import { NextResponse } from "next/server";
import {
  getPlatformTenant,
  updateTenantLicense,
} from "@/lib/services/platform";
import { readJsonBody, withPlatformOwner } from "@/lib/platform-http";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  return withPlatformOwner(async () => {
    const { id } = await params;
    const tenant = await getPlatformTenant(id);
    if (!tenant)
      return NextResponse.json(
        { error: "Workspace not found" },
        { status: 404 },
      );
    return NextResponse.json({ tenant });
  });
}

export async function PATCH(req: Request, { params }: Ctx) {
  return withPlatformOwner(async (owner) => {
    const { id } = await params;
    const tenant = await updateTenantLicense(
      owner,
      id,
      await readJsonBody(req),
    );
    return NextResponse.json({ tenant });
  });
}
