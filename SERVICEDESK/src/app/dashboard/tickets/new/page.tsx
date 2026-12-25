import { requirePermission } from "@/lib/authz/actor";
import { coveredDepartments } from "@/lib/authz/policy";
import { listDepartments } from "@/lib/services/rbac";
import { db } from "@/lib/db";
import { customers, tags } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { NewTicketForm } from "@/components/new-ticket-form";

export const dynamic = "force-dynamic";

export default async function NewTicketPage() {
  const actor = await requirePermission("ticket.create");
  const covered = coveredDepartments(actor, "ticket.create");
  const [customerRows, tagRows, deptRows] = await Promise.all([
    db
      .select({
        id: customers.id,
        name: customers.name,
        email: customers.email,
      })
      .from(customers)
      .where(eq(customers.tenantId, actor.tenantId)),
    db
      .select({ name: tags.name })
      .from(tags)
      .where(eq(tags.tenantId, actor.tenantId)),
    listDepartments(actor.tenantId),
  ]);

  // Departments the actor may create tickets in: covered by scope or membership.
  const departments = deptRows
    .filter(
      (d) =>
        d.department.isActive &&
        (covered.all ||
          covered.ids.includes(d.department.id) ||
          actor.departmentIds.includes(d.department.id)),
    )
    .map((d) => ({
      id: d.department.id,
      name: d.department.name,
      isRestricted: d.department.isRestricted,
    }));

  return (
    <NewTicketForm
      customers={customerRows}
      tagNames={tagRows.map((t) => t.name)}
      departments={departments}
    />
  );
}
