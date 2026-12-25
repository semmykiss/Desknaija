import { NextResponse } from "next/server";
import { listPlatformAudit } from "@/lib/services/platform";
import { withPlatformOwner } from "@/lib/platform-http";

export async function GET(req: Request) {
  return withPlatformOwner(async () => {
    const url = new URL(req.url);
    const raw = Number(url.searchParams.get("limit") ?? "50");
    const limit = Number.isFinite(raw) ? raw : 50;
    return NextResponse.json({ audit: await listPlatformAudit(limit) });
  });
}
