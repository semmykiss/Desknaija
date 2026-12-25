-- Phase 2 (2f): SCIM 2.0 user/group provisioning.
--
-- scim_tokens: per-tenant bearer credentials used by identity providers
--              (Entra ID, Okta, etc.) to call /api/scim/v2. Only the public
--              token id/prefix are stored in clear; the secret half is kept as
--              a SHA-256 hash and shown once at creation. Tokens are revoked
--              (soft), never hard-deleted.
-- scim_external_id: provider-assigned externalId stored on SCIM-managed users
--              and groups so filters/updates round-trip.

create table if not exists scim_tokens (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name varchar(150) not null,
  description varchar(500),
  token_id varchar(40) not null unique,
  prefix varchar(60) not null,
  secret_hash varchar(128) not null,
  status varchar(20) not null default 'active',
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists scim_tokens_tenant_idx on scim_tokens (tenant_id, created_at);

alter table users add column if not exists scim_external_id varchar(255);
alter table teams add column if not exists scim_external_id varchar(255);

create index if not exists users_tenant_scim_external_idx on users (tenant_id, scim_external_id);
create index if not exists teams_tenant_scim_external_idx on teams (tenant_id, scim_external_id);

-- RBAC backfill: permission catalogue rows + grants on existing system roles.
insert into permissions (code, description, category) values
  ('scim.view', 'View SCIM provisioning tokens and directory sync configuration', 'identity'),
  ('scim.manage', 'Create, configure and revoke SCIM provisioning tokens', 'identity')
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, 'scim.manage'
from roles r
where r.is_system = true and r.key = 'tenant_admin'
on conflict (role_id, permission_code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, 'scim.view'
from roles r
where r.is_system = true and r.key in ('tenant_admin', 'auditor')
on conflict (role_id, permission_code) do nothing;
