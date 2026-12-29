import { NextResponse } from "next/server";
import { listProviderApps } from "@/lib/services/provider-apps";
import { withPlatformOwner } from "@/lib/platform-http";

/** Deployment-level OAuth provider app status for the owner console. */
export async function GET() {
  return withPlatformOwner(async () => {
    const apps = await listProviderApps();
    return NextResponse.json({ apps });
  });
}
