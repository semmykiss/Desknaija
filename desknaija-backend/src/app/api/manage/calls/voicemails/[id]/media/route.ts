import { NextResponse } from "next/server";
import { guardPermission } from "@/lib/authz/http";
import { getVoicemailRecord, fetchVoicemailMedia } from "@/lib/services/call-voicemail";
import { recordingResponseHeaders } from "@/lib/telephony/recording-media";
import { ServiceError } from "@/lib/services/errors";
import { RecordingMediaError } from "@/lib/telephony/recording-media";

type Params = { params: Promise<{ id: string }> };

/** Stream voicemail audio through the authenticated API (no provider URLs). */
export async function GET(_req: Request, { params }: Params) {
  const guard = await guardPermission("call.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    const row = await getVoicemailRecord(guard.actor.tenantId, id);
    if (!row)
      return NextResponse.json(
        { error: "Voicemail not found" },
        { status: 404 },
      );
    const media = await fetchVoicemailMedia(guard.actor.tenantId, row);
    return new NextResponse(media.body, {
      status: 200,
      headers: recordingResponseHeaders(media, `voicemail-${row.id}.mp3`),
    });
  } catch (e) {
    if (e instanceof ServiceError)
      return NextResponse.json({ error: e.message }, { status: e.status });
    if (e instanceof RecordingMediaError)
      return NextResponse.json({ error: e.message }, { status: e.status });
    console.error("Voicemail media error", e);
    return NextResponse.json(
      { error: "Could not load voicemail audio" },
      { status: 502 },
    );
  }
}
