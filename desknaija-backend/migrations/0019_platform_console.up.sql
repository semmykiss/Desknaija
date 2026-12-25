-- Phase 2l: platform owner console, tenant licensing and owner-only sessions.
-- Additive and reversible; platform owners and tenants are soft-disabled only
-- (is_active / license status), never hard-deleted by the console.

create table if not exists platform_owners (
  id uuid primary key default gen_random_uuid(),
  email varchar(320) not null unique,
  name varchar(200) not null,
  password_hash text not null,
  is_active boolean not null default true,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists tenant_licenses (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null unique references tenants(id) on delete cascade,
  plan varchar(30) not null default 'free',
  status varchar(20) not null default 'active',
  seats integer,
  license_key varchar(64) not null unique,
  expires_at timestamptz,
  notes varchar(500),
  created_by uuid references platform_owners(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists tenant_licenses_status_idx on tenant_licenses (status, plan);

create table if not exists platform_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_owner_id uuid references platform_owners(id) on delete set null,
  actor_name varchar(200),
  action varchar(100) not null,
  entity_type varchar(100) not null,
  entity_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists platform_audit_created_idx on platform_audit_logs (created_at desc);

-- Backfill a license row for every existing workspace so licensing covers the
-- whole estate from day one. Unknown legacy plan values fall back to 'free'.
insert into tenant_licenses (tenant_id, plan, status, seats, license_key)
select
  t.id,
  case when t.plan in ('free', 'starter', 'pro', 'enterprise') then t.plan else 'free' end,
  'active',
  null,
  'DN-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 20))
from tenants t
where not exists (select 1 from tenant_licenses l where l.tenant_id = t.id);
