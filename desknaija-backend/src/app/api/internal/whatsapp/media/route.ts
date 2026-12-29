import { NextResponse } from "next/server";
import { errorResponse, readJson } from "@/lib/authz/http";
import { requireWorkerAuth } from "@/lib/channels/worker-auth";
import { processWhatsAppMediaJob } from "@/lib/services/whatsapp-media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Worker-only: download, scan and privately store one inbound WhatsApp media job. */
export async function POST(req: Request) {
  try {
    requireWorkerAuth(req);
    const body = await readJson(req);
    const jobId =
      body && typeof body.jobId === "string" ? body.jobId : null;
    if (!jobId) {
      return NextResponse.json({ error: "jobId is required" }, { status: 400 });
    }
    const result = await processWhatsAppMediaJob(jobId);
    return NextResponse.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
