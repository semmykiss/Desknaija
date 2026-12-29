import { requirePermission } from "@/lib/authz/actor";
import { hasPermission } from "@/lib/authz/policy";
import {
  getTaskOptions,
  getTaskStats,
  listTasks,
} from "@/lib/services/tasks";
import {
  TasksManager,
  type TaskManagerFilters,
} from "@/components/tasks-manager";

export const dynamic = "force-dynamic";

function str(v: string | string[] | undefined): string | null {
  if (Array.isArray(v)) return v[0] ?? null;
  return v ?? null;
}

export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await requirePermission("task.view");
  const sp = await searchParams;

  const initialFilters: TaskManagerFilters = {
    status: str(sp.status) ?? "active",
    priority: str(sp.priority) ?? "all",
    caseType: str(sp.caseType) ?? "all",
    assigneeId: str(sp.assigneeId) ?? "all",
    departmentId: str(sp.departmentId) ?? "all",
    groupId: str(sp.groupId) ?? "all",
    due: str(sp.due) ?? "all",
    ticketId: str(sp.ticket) ?? str(sp.ticketId) ?? "",
    customerId: str(sp.customer) ?? str(sp.customerId) ?? "",
    companyId: str(sp.company) ?? str(sp.companyId) ?? "",
    search: str(sp.search) ?? "",
  };

  const [tasks, stats, options] = await Promise.all([
    listTasks(actor, {
      status: initialFilters.status,
      priority: initialFilters.priority,
      caseType: initialFilters.caseType,
      assigneeId: initialFilters.assigneeId,
      departmentId: initialFilters.departmentId,
      groupId: initialFilters.groupId,
      due: initialFilters.due,
      ticketId: initialFilters.ticketId || null,
      customerId: initialFilters.customerId || null,
      companyId: initialFilters.companyId || null,
      search: initialFilters.search || null,
    }),
    getTaskStats(actor),
    getTaskOptions(actor),
  ]);

  const openNew = ["1", "true", "yes"].includes(
    (str(sp.new) ?? "").toLowerCase(),
  );

  return (
    <TasksManager
      initialTasks={tasks}
      initialStats={stats}
      options={options}
      canCreate={hasPermission(actor, "task.create")}
      canManage={hasPermission(actor, "task.manage")}
      currentUser={{ id: actor.userId, name: actor.name }}
      initialFilters={initialFilters}
      initialSelectedTaskId={str(sp.task)}
      openNewOnLoad={openNew}
    />
  );
}
