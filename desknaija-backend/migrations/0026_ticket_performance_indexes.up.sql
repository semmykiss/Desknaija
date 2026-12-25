-- Ticket list / detail hot-path indexes.
-- Additive only.

create index if not exists tickets_tenant_updated_idx
  on tickets (tenant_id, updated_at);

create index if not exists tickets_tenant_status_updated_idx
  on tickets (tenant_id, status, updated_at);

create index if not exists tickets_tenant_assignee_status_idx
  on tickets (tenant_id, assignee_id, status);

create index if not exists tickets_tenant_due_idx
  on tickets (tenant_id, due_at);

create index if not exists messages_ticket_created_idx
  on messages (ticket_id, created_at);

create index if not exists ticket_events_ticket_created_idx
  on ticket_events (ticket_id, created_at);
