import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { convertChatToTicket } from "@/lib/services/chat";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  try {
    const ticket = await convertChatToTicket({
      tenantId: session.user.tenantId,
      conversationId: id,
      actorId: session.user.id,
      actorName: session.user.name,
    });
    return NextResponse.json({ ticket }, { status: 201 });
  } catch (e: any) {
    return NextResponse.json({ error: e.message ?? "Conversion failed" }, { status: 400 });
  }
}
