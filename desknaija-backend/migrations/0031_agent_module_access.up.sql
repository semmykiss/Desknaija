-- Direct per-agent module access + optional module selection on invitations.
-- Additive and idempotent.

alter table invite_tokens add column if not exists modules jsonb;
alter table invite_tokens add column if not exists job_description text;

create table if not exists agent_access_profiles (
  tenant_id uuid not null references tenants(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  modules jsonb not null default '[]'::jsonb,
  job_description text,
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);

create index if not exists agent_access_profiles_tenant_idx
  on agent_access_profiles (tenant_id);
