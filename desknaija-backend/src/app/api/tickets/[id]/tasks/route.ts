import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import { createTicketTask, listTicketTasks } from "@/lib/services/ticket-tasks";

/** List tasks for a ticket. */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("ticket.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    const tasks = await listTicketTasks(guard.actor, id);
    return NextResponse.json({ tasks });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Create a task on a ticket. */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await guardPermission("ticket.update");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { id } = await params;
  try {
    const task = await createTicketTask(guard.actor, id, {
      title: String(body.title ?? ""),
      notes:
        typeof body.notes === "string" || body.notes === null
          ? (body.notes as string | null)
          : null,
      assigneeId:
        typeof body.assigneeId === "string" || body.assigneeId === null
          ? (body.assigneeId as string | null)
          : null,
      dueAt:
        typeof body.dueAt === "string" || body.dueAt === null
          ? (body.dueAt as string | null)
          : null,
      position: typeof body.position === "number" ? body.position : undefined,
    });
    return NextResponse.json({ task }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
