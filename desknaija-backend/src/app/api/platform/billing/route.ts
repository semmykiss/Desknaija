import { NextResponse } from "next/server";
import { getPlatformBillingOverview } from "@/lib/services/billing";
import { withPlatformOwner } from "@/lib/platform-http";

export async function GET() {
  return withPlatformOwner(async () =>
    NextResponse.json(await getPlatformBillingOverview()),
  );
}
