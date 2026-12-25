import { NextResponse } from "next/server";
import { withPlatformOwner } from "@/lib/platform-http";

export async function GET() {
  return withPlatformOwner(async (owner) =>
    NextResponse.json({
      owner: { id: owner.id, name: owner.name, email: owner.email },
      console: { rootDomain: process.env.PLATFORM_ROOT_DOMAIN || null },
    }),
  );
}
