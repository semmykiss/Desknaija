import { NextResponse } from "next/server";
import { errorResponse, guardPermission } from "@/lib/authz/http";
import {
  sendTestInboundEmail,
  sendTestSmtpEmail,
} from "@/lib/services/channels";
import { ServiceError } from "@/lib/services/errors";

type Params = { params: Promise<{ id: string }> };

/**
 * Admin action: inject a sample inbound email through the real inbound pipeline
 * (creates/replies to a ticket, customer and audit entries) so a workspace can
 * verify an inbound email channel without an external provider.
 */
export async function POST(_req: Request, { params }: Params) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    // SMTP connections send a real outbound test message; inbound email
    // channels inject a sample webhook delivery through the ingest pipeline.
    const result = await sendTestSmtpEmail(guard.actor, id).catch((e) => {
      if (
        e instanceof ServiceError &&
        e.status === 400 &&
        /only available for SMTP/.test(e.message)
      ) {
        return null;
      }
      throw e;
    });
    if (result) {
      if (result.outcome === "failed") {
        return NextResponse.json(
          { ok: false, result, error: result.error },
          { status: 502 },
        );
      }
      return NextResponse.json({ ok: true, result });
    }
    const inbound = await sendTestInboundEmail(guard.actor, id);
    return NextResponse.json({ ok: true, result: inbound });
  } catch (e) {
    return errorResponse(e);
  }
}
