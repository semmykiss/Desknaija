import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { authorizeTicket } from "@/lib/authz/tickets";
import {
  heartbeatPresence,
  leavePresence,
  listPresence,
} from "@/lib/ticket-presence";
import { z } from "zod";

type Params = { params: Promise<{ id: string }> };

const postSchema = z.object({
  replying: z.boolean().optional(),
  leave: z.boolean().optional(),
});

/** Peers currently viewing this ticket (excluding the caller). */
export async function GET(_req: Request, { params }: Params) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    await authorizeTicket(guard.actor, id, "ticket.view");
    return NextResponse.json({
      peers: await listPresence(guard.actor.tenantId, id, guard.actor.userId),
    });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Register or refresh the caller's viewing/typing heartbeat. */
export async function POST(req: Request, { params }: Params) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const parsed = postSchema.safeParse((await readJson(req)) ?? {});
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    await authorizeTicket(guard.actor, id, "ticket.view");
    if (parsed.data.leave) {
      await leavePresence(guard.actor.tenantId, id, guard.actor.userId);
      return NextResponse.json({
        peers: await listPresence(guard.actor.tenantId, id, guard.actor.userId),
      });
    }
    const peers = await heartbeatPresence(
      guard.actor.tenantId,
      id,
      { userId: guard.actor.userId, name: guard.actor.name },
      parsed.data.replying === true,
    );
    return NextResponse.json({ peers });
  } catch (e) {
    return errorResponse(e);
  }
}

