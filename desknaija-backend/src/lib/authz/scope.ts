/**
 * Drizzle SQL fragments for scope-aware queries. These mirror the pure
 * predicates in ./policy.ts and are the single source of truth for list,
 * search, report and export queries.
 */
import { sql, type SQL } from "drizzle-orm";
import { departments, tickets } from "@/lib/db/schema";
import type { Actor } from "./policy";
import type { PermissionCode } from "./permissions";

function memberDepartmentClause(actor: Actor): SQL {
  if (actor.departmentIds.length === 0) return sql`false`;
  const list = sql.join(
    actor.departmentIds.map((id) => sql`${id}`),
    sql`, `,
  );
  return sql`${tickets.departmentId} in (${list})`;
}

/**
 * SQL predicate: the ticket row (table `tickets`) is visible to the actor.
 * Restricted departments are visible only to their active members; everything
 * else requires a `ticket.view` assignment whose scope covers the ticket.
 */
export function visibleTicketSqlFor(
  actor: Actor,
  permission: PermissionCode,
): SQL {
  const unrestricted = sql`not exists (select 1 from ${departments} d where d.id = ${tickets.departmentId} and d.is_restricted = true)`;
  const restrictedClause = sql`(${unrestricted} or (${tickets.departmentId} is not null and ${memberDepartmentClause(actor)}))`;

  const scopeClauses: SQL[] = [];
  for (const a of actor.assignments) {
    if (!a.permissions.includes(permission)) continue;
    if (a.scopeType === "tenant") {
      scopeClauses.push(sql`true`);
    } else if (a.scopeType === "department") {
      scopeClauses.push(sql`${tickets.departmentId} = ${a.scopeId}`);
    } else if (a.scopeType === "group") {
      scopeClauses.push(sql`${tickets.groupId} = ${a.scopeId}`);
    } else if (a.scopeType === "own") {
      scopeClauses.push(sql`${tickets.assigneeId} = ${actor.userId}`);
    }
  }
  if (scopeClauses.length === 0) return sql`false`;
  return sql`(${restrictedClause} and (${sql.join(scopeClauses, sql` or `)}))`;
}

/**
 * SQL predicate: the ticket row (table `tickets`) is visible to the actor.
 * Restricted departments are visible only to their active members; everything
 * else requires a `ticket.view` assignment whose scope covers the ticket.
 */
export function visibleTicketSql(actor: Actor): SQL {
  return visibleTicketSqlFor(actor, "ticket.view");
}

/** SQL predicate for alias `t` of tickets (raw analytics queries). */
export function visibleTicketSqlAlias(actor: Actor, alias: SQL): SQL {
  const unrestricted = sql`not exists (select 1 from departments d where d.id = ${alias}.department_id and d.is_restricted = true)`;
  const member =
    actor.departmentIds.length === 0
      ? sql`false`
      : sql`${alias}.department_id in (${sql.join(
          actor.departmentIds.map((id) => sql`${id}`),
          sql`, `,
        )})`;
  const restrictedClause = sql`(${unrestricted} or (${alias}.department_id is not null and ${member}))`;

  const scopeClauses: SQL[] = [];
  for (const a of actor.assignments) {
    if (!a.permissions.includes("ticket.view")) continue;
    if (a.scopeType === "tenant") scopeClauses.push(sql`true`);
    else if (a.scopeType === "department")
      scopeClauses.push(sql`${alias}.department_id = ${a.scopeId}`);
    else if (a.scopeType === "group")
      scopeClauses.push(sql`${alias}.group_id = ${a.scopeId}`);
    else if (a.scopeType === "own")
      scopeClauses.push(sql`${alias}.assignee_id = ${actor.userId}`);
  }
  if (scopeClauses.length === 0) return sql`false`;
  return sql`(${restrictedClause} and (${sql.join(scopeClauses, sql` or `)}))`;
}
