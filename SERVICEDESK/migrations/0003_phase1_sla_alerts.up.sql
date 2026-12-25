-- Phase 1 (1a): SLA alert ledger.
--
-- Records which SLA warnings/breaches have already been announced for a
-- ticket so the cron monitor and the per-request refresh stay idempotent:
-- a given (ticket, kind) pair is only ever fired once. Adding a row here is
-- the single source of truth for "we already told someone about this".
--
-- kinds: fr_at_risk | res_at_risk | fr_breached | res_breached

create table if not exists sla_alerts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  ticket_id uuid not null references tickets(id) on delete cascade,
  kind varchar(30) not null,
  sent_at timestamptz not null default now()
);

create unique index if not exists sla_alerts_ticket_kind_idx on sla_alerts (ticket_id, kind);
create index if not exists sla_alerts_tenant_idx on sla_alerts (tenant_id);
