-- Reverse of 0006_phase1_ticket_links.up.sql. Drops only columns it added.

drop index if exists tickets_tenant_merged_idx;
drop index if exists tickets_tenant_parent_idx;

alter table tickets drop column if exists merged_at;
alter table tickets drop column if exists merged_into_id;
alter table tickets drop column if exists parent_ticket_id;
