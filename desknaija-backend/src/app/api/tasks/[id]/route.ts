import { NextResponse } from "next/server";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import {
  deleteTask,
  getTask,
  updateTask,
  type UpdateTaskInput,
} from "@/lib/services/tasks";

type Params = { params: Promise<{ id: string }> };

/** Task detail + comment / activity feed. */
export async function GET(_req: Request, { params }: Params) {
  const guard = await guardPermission("task.view");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json(await getTask(guard.actor, id));
  } catch (e) {
    return errorResponse(e);
  }
}

/** Update a task (fields, status, assignment, checklist, links). */
export async function PATCH(req: Request, { params }: Params) {
  const guard = await guardPermission("task.manage");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { id } = await params;
  try {
    const task = await updateTask(
      guard.actor,
      id,
      body as unknown as UpdateTaskInput,
    );
    return NextResponse.json({ task });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Delete a task. */
export async function DELETE(_req: Request, { params }: Params) {
  const guard = await guardPermission("task.manage");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    await deleteTask(guard.actor, id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
