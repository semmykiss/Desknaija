import { NextResponse } from "next/server";
import { errorResponse, guardPermission, readJson } from "@/lib/authz/http";
import {
  createTask,
  getTaskStats,
  listTasks,
  type CreateTaskInput,
} from "@/lib/services/tasks";

/** List visible tasks; supports status/priority/caseType/assignee/due/search filters. */
export async function GET(req: Request) {
  const guard = await guardPermission("task.view");
  if (!guard.ok) return guard.response;
  const url = new URL(req.url);
  try {
    const [rows, stats] = await Promise.all([
      listTasks(guard.actor, {
        status: url.searchParams.get("status"),
        priority: url.searchParams.get("priority"),
        caseType: url.searchParams.get("caseType"),
        assigneeId: url.searchParams.get("assigneeId"),
        departmentId: url.searchParams.get("departmentId"),
        groupId: url.searchParams.get("groupId"),
        ticketId: url.searchParams.get("ticketId"),
        customerId: url.searchParams.get("customerId"),
        companyId: url.searchParams.get("companyId"),
        search: url.searchParams.get("search"),
        due: url.searchParams.get("due"),
        limit: Number(url.searchParams.get("limit") ?? 300) || 300,
      }),
      getTaskStats(guard.actor),
    ]);
    return NextResponse.json({ rows, stats });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Create a task. */
export async function POST(req: Request) {
  const guard = await guardPermission("task.create");
  if (!guard.ok) return guard.response;
  const body = await readJson(req);
  if (!body)
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  try {
    const task = await createTask(
      guard.actor,
      body as unknown as CreateTaskInput,
    );
    return NextResponse.json({ task }, { status: 201 });
  } catch (e) {
    return errorResponse(e);
  }
}
