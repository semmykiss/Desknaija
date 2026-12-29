import { NextResponse } from "next/server";
import {
  removeProviderApp,
  saveProviderApp,
} from "@/lib/services/provider-apps";
import { readJsonBody, withPlatformOwner } from "@/lib/platform-http";

type Ctx = { params: Promise<{ provider: string }> };

/** Save (or replace) the owner-console config for meta or x. */
export async function PUT(req: Request, { params }: Ctx) {
  return withPlatformOwner(async (owner) => {
    const { provider } = await params;
    const app = await saveProviderApp(owner, provider, await readJsonBody(req));
    return NextResponse.json({ app });
  });
}

/** Remove the saved override; server env fallback (if any) still applies. */
export async function DELETE(_req: Request, { params }: Ctx) {
  return withPlatformOwner(async (owner) => {
    const { provider } = await params;
    const app = await removeProviderApp(owner, provider);
    return NextResponse.json({ app });
  });
}
