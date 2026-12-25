import { NextResponse } from "next/server";
import { authorizeCron } from "@/lib/authz/cron";
import { refreshExpiringSocialConnections } from "@/lib/services/social-oauth";

async function run(req: Request) {
  const denied = await authorizeCron(req);
  if (denied) return denied;
  const social = await refreshExpiringSocialConnections();
  return NextResponse.json({ ok: true, social });
}

export async function POST(req: Request) {
  return run(req);
}

export async function GET(req: Request) {
  return run(req);
}
