import { NextResponse } from "next/server";
import { authorizeCron } from "@/lib/authz/cron";
import { runBillingJobs } from "@/lib/services/billing";

async function run(req: Request) {
  const denied = await authorizeCron(req);
  if (denied) return denied;

  // Optional catch-up clock for ops (`?asOf=ISO` on GET, { asOf } on POST).
  let asOf: Date | null = null;
  const query = new URL(req.url).searchParams.get("asOf");
  if (query) asOf = new Date(query);
  if (req.method === "POST") {
    const body = (await req.json().catch(() => null)) as {
      asOf?: unknown;
    } | null;
    if (body && typeof body.asOf === "string") asOf = new Date(body.asOf);
    else if (body && body.asOf !== undefined) {
      return NextResponse.json(
        { error: "asOf must be an ISO date string" },
        { status: 400 },
      );
    }
  }
  if (asOf && Number.isNaN(asOf.getTime())) {
    return NextResponse.json(
      { error: "asOf must be a valid date" },
      { status: 400 },
    );
  }
  const results = await runBillingJobs(asOf ?? new Date());
  return NextResponse.json({ ok: true, results });
}

/**
 * Billing cron: renewals, scheduled downgrades/cancellations, dunning retries
 * and trial-expiry reporting. Authorised with CRON_SECRET or a platform admin.
 */
export async function POST(req: Request) {
  return run(req);
}

export async function GET(req: Request) {
  return run(req);
}
