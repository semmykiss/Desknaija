import { NextResponse } from "next/server";
import { setPlatformOwnerActive } from "@/lib/services/platform";
import { readJsonBody, withPlatformOwner } from "@/lib/platform-http";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  return withPlatformOwner(async (actor) => {
    const { id } = await params;
    const owner = await setPlatformOwnerActive(
      actor,
      id,
      await readJsonBody(req),
    );
    return NextResponse.json({ owner });
  });
}
