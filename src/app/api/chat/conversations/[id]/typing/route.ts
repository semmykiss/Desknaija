import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { getTyping, markTyping } from "@/lib/chat-presence";
import { publish } from "@/lib/chat-events";

// Agent endpoint: GET polls typing state, POST signals the agent is typing.
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  return NextResponse.json(getTyping(id));
}

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  markTyping(id, "agent");
  publish(id, "typing", { who: "agent" });
  return NextResponse.json({ ok: true });
}