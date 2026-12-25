import { NextResponse } from "next/server";
import {
  createPlatformOwner,
  listPlatformOwners,
} from "@/lib/services/platform";
import { readJsonBody, withPlatformOwner } from "@/lib/platform-http";

export async function GET() {
  return withPlatformOwner(async () =>
    NextResponse.json({ owners: await listPlatformOwners() }),
  );
}

export async function POST(req: Request) {
  return withPlatformOwner(async (owner) => {
    const created = await createPlatformOwner(owner, await readJsonBody(req));
    return NextResponse.json({ owner: created }, { status: 201 });
  });
}
