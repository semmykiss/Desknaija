import { NextResponse } from "next/server";
import { guardPermission, readJson, errorResponse } from "@/lib/authz/http";
import {
  deleteTicketTask,
  updateTicketTask,
} from "@/lib/services/ticket-tasks";

/** Update a task (title, notes, assignee, due date, done, position). */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string; taskId: string }> },
) {
  const guard = await guardPermission("ticket.update");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { id, taskId } = await params;
  try {
    const task = await updateTicketTask(guard.actor, id, taskId, {
      ...(body.title !== undefined ? { title: String(body.title) } : {}),
      ...(body.notes !== undefined
        ? { notes: body.notes === null ? null : String(body.notes) }
        : {}),
      ...(body.assigneeId !== undefined
        ? {
            assigneeId:
              body.assigneeId === null ? null : String(body.assigneeId),
          }
        : {}),
      ...(body.dueAt !== undefined
        ? { dueAt: body.dueAt === null ? null : String(body.dueAt) }
        : {}),
      ...(body.done !== undefined ? { done: Boolean(body.done) } : {}),
      ...(body.position !== undefined
        ? { position: Number(body.position) }
        : {}),
    });
    return NextResponse.json({ task });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Delete a task. */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string; taskId: string }> },
) {
  const guard = await guardPermission("ticket.update");
  if (!guard.ok) return guard.response;
  const { id, taskId } = await params;
  try {
    await deleteTicketTask(guard.actor, id, taskId);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
