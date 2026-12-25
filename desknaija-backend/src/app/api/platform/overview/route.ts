import { NextResponse } from "next/server";
import { platformOverview } from "@/lib/services/platform";
import { withPlatformOwner } from "@/lib/platform-http";

export async function GET() {
  return withPlatformOwner(async () =>
    NextResponse.json(await platformOverview()),
  );
}
