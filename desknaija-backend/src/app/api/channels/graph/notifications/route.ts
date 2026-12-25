import { NextResponse } from "next/server";
import { ingestGraphMessages } from "@/lib/channels/email-ingest";
import {
  resolveGraphNotification,
  type GraphNotification,
} from "@/lib/services/channels";

/**
 * Microsoft Graph change notifications for connected mailboxes.
 *
 * GET  - subscription validation handshake: echo `validationToken` as text/plain.
 * POST - validate `clientState`, then pull the delta for the matching connection.
 *
 * Graph retries non-2xx responses; ingestion is idempotent (channel_messages has
 * a unique provider id), so a duplicate notification is harmless.
 */
export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("validationToken");
  if (!token)
    return NextResponse.json(
      { error: "Missing validationToken" },
      { status: 400 },
    );
  return new NextResponse(token, {
    status: 200,
    headers: { "content-type": "text/plain" },
  });
}

export async function POST(req: Request) {
  const payload = (await req.json().catch(() => null)) as {
    value?: GraphNotification[];
  } | null;
  const notifications = Array.isArray(payload?.value) ? payload!.value : [];

  let accepted = 0;
  let processed = 0;
  for (const notification of notifications) {
    const target = await resolveGraphNotification(notification);
    if (!target) continue; // invalid clientState / unknown subscription
    accepted += 1;
    try {
      await ingestGraphMessages(target.connectionId);
      processed += 1;
    } catch (error) {
      // Recorded on the connection (last_error); Graph will retry.
      console.error(
        "Graph notification sync failed",
        target.connectionId,
        error,
      );
    }
  }

  // Always 202 so Graph does not treat an unknown notification as a failure.
  return NextResponse.json({ accepted, processed }, { status: 202 });
}
