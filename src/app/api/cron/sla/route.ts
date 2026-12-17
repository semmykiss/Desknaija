import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { tenants } from "@/lib/db/schema";
import { recomputeSlaStatuses } from "@/lib/services/tickets";
import { getSession } from "@/lib/auth/session";

async function run() {
  const secret = process.env.CRON_SECRET ?? "dev-cron-secret";
  const rows = await db.select({ id: tenants.id }).from(tenants);
  const results: Record<string, { updated: number; breached: number }> = {};
  for (const t of rows) {
    results[t.id] = await recomputeSlaStatuses(t.id);
  }
  return results;
}

export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET ?? "dev-cron-secret";
  const header = req.headers.get("x-cron-secret");
  const session = await getSession();
  const isAdmin = session?.user && ["owner", "admin"].includes(session.user.role);
  if (header !== secret && !isAdmin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ ok: true, results: await run() });
}

export async function GET(req: Request) {
  // Vercel Cron sends a bearer token; header secret also accepted.
  const secret = process.env.CRON_SECRET ?? "dev-cron-secret";
  const auth = req.headers.get("x-cron-secret") ?? req.headers.get("authorization")?.replace("Bearer ", "");
  const session = await getSession();
  const isAdmin = session?.user && ["owner", "admin"].includes(session.user.role);
  if (auth !== secret && !isAdmin) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ ok: true, results: await run() });
}
