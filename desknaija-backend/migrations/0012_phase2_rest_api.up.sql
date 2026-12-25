-- Phase 2 (2c): public REST API — scoped API keys, idempotency, rate limits.
--
-- api_keys:                per-tenant API keys. Only the public key id and
--                          prefix are stored in clear; the secret half is kept
--                          as a SHA-256 hash and shown once at creation. Keys
--                          are revoked (soft), never hard-deleted.
-- api_idempotency_keys:    request/response ledger for Idempotency-Key replay
--                          protection (24h TTL, unique per key + key value).
-- api_rate_limit_windows:  per-key fixed one-minute counters shared across
--                          server instances.

create table if not exists api_keys (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name varchar(150) not null,
  description varchar(500),
  key_id varchar(40) not null unique,
  prefix varchar(60) not null,
  secret_hash varchar(128) not null,
  scopes jsonb not null default '[]',
  rate_limit_per_minute integer not null default 60,
  status varchar(20) not null default 'active',
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists api_keys_tenant_idx on api_keys (tenant_id, created_at);

create table if not exists api_idempotency_keys (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  api_key_id uuid not null references api_keys(id) on delete cascade,
  idempotency_key varchar(255) not null,
  request_hash varchar(64) not null,
  status varchar(20) not null default 'processing',
  response_status integer,
  response_body text,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  expires_at timestamptz not null
);

create unique index if not exists api_idempotency_keys_unique_idx
  on api_idempotency_keys (api_key_id, idempotency_key);
create index if not exists api_idempotency_keys_expires_idx
  on api_idempotency_keys (expires_at);

create table if not exists api_rate_limit_windows (
  api_key_id uuid not null references api_keys(id) on delete cascade,
  window_start timestamptz not null,
  count integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (api_key_id, window_start)
);

create index if not exists api_rate_limit_windows_window_idx
  on api_rate_limit_windows (window_start);

-- RBAC backfill: permission catalogue rows + grants on existing system roles.
insert into permissions (code, description, category) values
  ('apikey.view', 'View API keys and their metadata (never the secret)', 'api'),
  ('apikey.manage', 'Create, configure and revoke public REST API keys', 'api')
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, 'apikey.manage'
from roles r
where r.is_system = true and r.key = 'tenant_admin'
on conflict (role_id, permission_code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, 'apikey.view'
from roles r
where r.is_system = true and r.key in ('tenant_admin', 'auditor')
on conflict (role_id, permission_code) do nothing;
