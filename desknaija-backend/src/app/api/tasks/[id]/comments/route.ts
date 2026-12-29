import { NextResponse } from "next/server";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import { addTaskComment } from "@/lib/services/tasks";

type Params = { params: Promise<{ id: string }> };

/** Add a comment to a task (notifies the assignee / creator / department). */
export async function POST(req: Request, { params }: Params) {
  const guard = await guardPermission("task.view");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { id } = await params;
  try {
    const comment = await addTaskComment(guard.actor, id, body.body);
    return NextResponse.json({ comment }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
