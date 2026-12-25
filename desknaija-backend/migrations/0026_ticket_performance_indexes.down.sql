-- Revert ticket performance indexes.

drop index if exists ticket_events_ticket_created_idx;
drop index if exists messages_ticket_created_idx;
drop index if exists tickets_tenant_due_idx;
drop index if exists tickets_tenant_assignee_status_idx;
drop index if exists tickets_tenant_status_updated_idx;
drop index if exists tickets_tenant_updated_idx;
