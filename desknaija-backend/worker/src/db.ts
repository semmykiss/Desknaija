import postgres from "postgres";
import { buildPrincipal, isUuid, resolveRbacV2 } from "./access.js";
import type { PrincipalStore, TicketRef } from "./types.js";

type UserRow = {
  id: string;
  tenant_id: string;
  name: string;
  email: string;
  role: string;
  settings: unknown;
};

type TicketRow = {
  id: string;
  tenant_id: string;
  assignee_id: string | null;
  status: string;
};

/**
 * Uses the existing DeskNaija tables (users, tenants, roles/role_assignments,
 * tickets). No duplicate identity or ticket schema is introduced.
 */
export function createPostgresStore(
  sql: postgres.Sql,
  env: Record<string, string | undefined> = process.env,
): PrincipalStore {
  return {
    async resolvePrincipal(userId, tenantId) {
      if (!isUuid(userId) || !isUuid(tenantId)) return null;

      const [row] = await sql<UserRow[]>`
        select
          u.id,
          u.tenant_id,
          u.name,
          u.email,
          u.role::text as role,
          t.settings
        from users u
        join tenants t on t.id = u.tenant_id
        where u.id = ${userId}
          and u.tenant_id = ${tenantId}
          and u.is_active = true
        limit 1
      `;
      if (!row) return null;

      const roleRows = await sql<{ key: string }[]>`
        select distinct r.key as key
        from role_assignments ra
        join roles r on r.id = ra.role_id
        where ra.tenant_id = ${tenantId}
          and ra.user_id = ${userId}
          and ra.is_active = true
          and r.is_active = true
      `;

      return buildPrincipal({
        userId: row.id,
        tenantId: row.tenant_id,
        name: row.name,
        email: row.email,
        legacyRole: row.role,
        roleKeys: roleRows.map((item) => item.key),
        rbacV2: resolveRbacV2(row.settings, env),
      });
    },

    async findTicket(tenantId, ticketId): Promise<TicketRef | null> {
      if (!isUuid(tenantId) || !isUuid(ticketId)) return null;
      const [row] = await sql<TicketRow[]>`
        select id, tenant_id, assignee_id, status::text as status
        from tickets
        where id = ${ticketId}
          and tenant_id = ${tenantId}
        limit 1
      `;
      if (!row) return null;
      return {
        id: row.id,
        tenantId: row.tenant_id,
        assigneeId: row.assignee_id,
        status: row.status,
      };
    },
  };
}
