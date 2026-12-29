import { NextResponse } from "next/server";
import { errorResponse, readJson } from "@/lib/authz/http";
import { requireWorkerAuth } from "@/lib/channels/worker-auth";
import { runWhatsAppRetentionSweep } from "@/lib/services/whatsapp-retention";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Worker-only: run the WhatsApp media/message retention sweep. */
export async function POST(req: Request) {
  try {
    requireWorkerAuth(req);
    const body = (await readJson(req).catch(() => ({}))) as Record<
      string,
      unknown
    >;
    const dryRun = body.dryRun === true;
    const limitPerTenant =
      typeof body.limitPerTenant === "number" &&
      Number.isInteger(body.limitPerTenant) &&
      body.limitPerTenant > 0
        ? Math.min(body.limitPerTenant, 500)
        : 100;
    const result = await runWhatsAppRetentionSweep({ dryRun, limitPerTenant });
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
