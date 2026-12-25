import { NextResponse } from "next/server";
import { listPlatformTenants, provisionTenant } from "@/lib/services/platform";
import { readJsonBody, withPlatformOwner } from "@/lib/platform-http";

export async function GET(req: Request) {
  return withPlatformOwner(async () => {
    const url = new URL(req.url);
    const tenants = await listPlatformTenants({
      search: url.searchParams.get("search") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
      plan: url.searchParams.get("plan") ?? undefined,
    });
    return NextResponse.json({ tenants });
  });
}

export async function POST(req: Request) {
  return withPlatformOwner(async (owner) => {
    const tenant = await provisionTenant(owner, await readJsonBody(req));
    return NextResponse.json({ tenant }, { status: 201 });
  });
}
