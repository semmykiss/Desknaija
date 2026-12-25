import { NextResponse } from "next/server";
import { guardPermission, errorResponse } from "@/lib/authz/http";
import {
  transcribeVoicemail,
  serializeVoicemail,
} from "@/lib/services/call-voicemail";
import { db } from "@/lib/db";
import { callLog } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

type Params = { params: Promise<{ id: string }> };

/** Re-run speech-to-text for a voicemail (requires call.manage). */
export async function POST(_req: Request, { params }: Params) {
  const guard = await guardPermission("call.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    const result = await transcribeVoicemail({
      tenantId: guard.actor.tenantId,
      id,
      actorId: guard.actor.userId,
      actorName: guard.actor.name,
    });
    if (!result.row)
      return NextResponse.json(
        { error: "Voicemail not found" },
        { status: 404 },
      );
    const [call] = await db
      .select({ callSid: callLog.callSid })
      .from(callLog)
      .where(eq(callLog.id, result.row.callLogId))
      .limit(1);
    return NextResponse.json({
      transcribed: result.transcribed,
      row: serializeVoicemail(result.row, {
        callSid: call?.callSid ?? null,
      }),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
