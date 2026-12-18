-- Phase 2 (2a): Microsoft Graph email channel.
--
-- channel_connections: per-tenant inbound/outbound channel configuration.
--                      The OAuth client secret is stored encrypted (AES-256-GCM)
--                      in `secret`; everything non-secret lives in `config`.
-- channel_messages:    idempotency + threading ledger for every inbound and
--                      outbound message handled by a channel.
--
-- Graph delta sync state (`delta_link`), webhook subscription state and the
-- clientState used to authenticate notifications also live on the connection.

create table if not exists channel_connections (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  type varchar(40) not null,
  name varchar(150) not null,
  address varchar(320) not null,
  status varchar(20) not null default 'active',
  config jsonb not null default '{}',
  secret text,
  delta_link text,
  subscription_id varchar(200),
  subscription_expires_at timestamptz,
  client_state varchar(128),
  last_sync_at timestamptz,
  last_error text,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, type, address)
);

create index if not exists channel_connections_tenant_idx on channel_connections (tenant_id);
create index if not exists channel_connections_status_idx on channel_connections (tenant_id, status);

create table if not exists channel_messages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  connection_id uuid not null references channel_connections(id) on delete cascade,
  external_id varchar(512) not null,
  internet_message_id varchar(512),
  conversation_id varchar(512),
  direction varchar(10) not null,
  ticket_id uuid references tickets(id) on delete set null,
  from_address varchar(320),
  subject varchar(400),
  status varchar(20) not null default 'processed',
  error text,
  received_at timestamptz,
  created_at timestamptz not null default now(),
  unique (connection_id, external_id)
);

create index if not exists channel_messages_tenant_idx on channel_messages (tenant_id);
create index if not exists channel_messages_ticket_idx on channel_messages (tenant_id, ticket_id);
create index if not exists channel_messages_conversation_idx on channel_messages (tenant_id, connection_id, conversation_id);
create index if not exists channel_messages_internet_idx on channel_messages (tenant_id, internet_message_id);

alter table email_log add column if not exists provider varchar(30) not null default 'resend';

-- RBAC backfill: permission catalogue rows + grants on existing system roles.
insert into permissions (code, description, category) values
  ('channel.view', 'View connected email/WhatsApp/Teams channels and their sync state', 'channels'),
  ('channel.manage', 'Connect, configure, sync and disconnect channels', 'channels')
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, 'channel.manage'
from roles r
where r.is_system = true and r.key = 'tenant_admin'
on conflict (role_id, permission_code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, 'channel.view'
from roles r
where r.is_system = true and r.key in ('tenant_admin', 'department_manager', 'auditor')
on conflict (role_id, permission_code) do nothing;
