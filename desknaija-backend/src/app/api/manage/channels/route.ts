import { NextResponse } from "next/server";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import {
  createChannelConnection,
  listChannelConnections,
} from "@/lib/services/channels";

export async function GET() {
  const guard = await guardPermission("channel.view");
  if (!guard.ok) return guard.response;
  try {
    return NextResponse.json({
      rows: await listChannelConnections(guard.actor),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(req: Request) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const row = await createChannelConnection(guard.actor, body);
    return NextResponse.json({ row }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
