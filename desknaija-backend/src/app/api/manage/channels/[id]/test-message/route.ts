import { NextResponse } from "next/server";
import { errorResponse, guardPermission } from "@/lib/authz/http";
import {
  sendTestSmsMessage,
  sendTestSocialMessage,
} from "@/lib/services/channels";
import { ServiceError } from "@/lib/services/errors";

type Params = { params: Promise<{ id: string }> };

/**
 * Admin action: inject a sample social or SMS message through the real
 * webhook/ingest pipeline (creates/replies to a ticket and audit entries).
 */
export async function POST(_req: Request, { params }: Params) {
  const guard = await guardPermission("channel.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    const social = await sendTestSocialMessage(guard.actor, id).catch((e) => {
      if (
        e instanceof ServiceError &&
        e.status === 400 &&
        /only available for social/.test(e.message)
      ) {
        return null;
      }
      throw e;
    });
    if (social) return NextResponse.json({ ok: true, result: social });
    const sms = await sendTestSmsMessage(guard.actor, id);
    return NextResponse.json({ ok: true, result: sms });
  } catch (e) {
    return errorResponse(e);
  }
}
