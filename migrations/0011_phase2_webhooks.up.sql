-- Phase 2 (2b): signed outbound webhooks + delivery ledger.
--
-- webhooks:           per-tenant outbound webhook endpoints. The HMAC signing
--                     secret is stored encrypted (AES-256-GCM) in `secret` and
--                     only returned in plaintext on create / rotate.
-- webhook_deliveries: one row per (event, webhook) delivery attempt chain, with
--                     retry schedule, response metadata and final status. Rows
--                     are retained even when a webhook is disabled (soft
--                     delete) so delivery history stays auditable.

create table if not exists webhooks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name varchar(150) not null,
  url varchar(2000) not null,
  description varchar(500),
  events jsonb not null default '[]',
  secret text not null,
  status varchar(20) not null default 'active',
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists webhooks_tenant_idx on webhooks (tenant_id);
create index if not exists webhooks_tenant_status_idx on webhooks (tenant_id, status);

create table if not exists webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  webhook_id uuid not null references webhooks(id) on delete cascade,
  event_id uuid not null,
  event_type varchar(80) not null,
  payload jsonb not null,
  status varchar(20) not null default 'pending',
  attempts integer not null default 0,
  max_attempts integer not null default 6,
  next_attempt_at timestamptz not null default now(),
  response_status integer,
  response_body text,
  error text,
  duration_ms integer,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists webhook_deliveries_tenant_idx on webhook_deliveries (tenant_id, created_at);
create index if not exists webhook_deliveries_webhook_idx on webhook_deliveries (webhook_id, created_at);
create index if not exists webhook_deliveries_due_idx on webhook_deliveries (status, next_attempt_at);

-- RBAC backfill: permission catalogue rows + grants on existing system roles.
insert into permissions (code, description, category) values
  ('webhook.view', 'View outbound webhooks and their delivery history', 'webhooks'),
  ('webhook.manage', 'Create, configure, rotate and disable outbound webhooks', 'webhooks')
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, 'webhook.manage'
from roles r
where r.is_system = true and r.key = 'tenant_admin'
on conflict (role_id, permission_code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, 'webhook.view'
from roles r
where r.is_system = true and r.key in ('tenant_admin', 'department_manager', 'auditor')
on conflict (role_id, permission_code) do nothing;
