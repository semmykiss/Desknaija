-- Phase 1 (1d): ticket relationships — parent/child links and merge targets.
--
-- parent_ticket_id: optional child→parent link (a ticket can have many children).
-- merged_into_id / merged_at: set on a duplicate ticket after it is merged into
--   its primary; the duplicate is closed and its history stays queryable.
-- Both are self-references with set-null semantics, so no history is destroyed.

alter table tickets add column if not exists parent_ticket_id uuid references tickets(id) on delete set null;
alter table tickets add column if not exists merged_into_id uuid references tickets(id) on delete set null;
alter table tickets add column if not exists merged_at timestamptz;

create index if not exists tickets_tenant_parent_idx on tickets (tenant_id, parent_ticket_id);
create index if not exists tickets_tenant_merged_idx on tickets (tenant_id, merged_into_id);
