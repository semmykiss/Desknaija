/**
 * Phase 0 RBAC schema (additive only).
 *
 * Nothing existing is dropped, renamed or rewritten in place: every legacy
 * column stays authoritative for the rollback path until a later, separately
 * reviewed migration.
 */

-- ---------------------------------------------------------------------------
-- Departments (tenant > department > group)
-- ---------------------------------------------------------------------------
create table if not exists departments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name varchar(200) not null,
  slug varchar(100) not null,
  description text,
  is_restricted boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists departments_tenant_slug_uq on departments (tenant_id, slug);
create index if not exists departments_tenant_idx on departments (tenant_id);

-- A user can belong to several departments.
create table if not exists user_departments (
  department_id uuid not null references departments(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete cascade,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (department_id, user_id)
);
create index if not exists user_departments_user_idx on user_departments (tenant_id, user_id);

-- ---------------------------------------------------------------------------
-- Permissions, roles and scoped role assignments
-- ---------------------------------------------------------------------------
create table if not exists permissions (
  code varchar(100) primary key,
  description varchar(300) not null,
  category varchar(50) not null
);

create table if not exists roles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references tenants(id) on delete cascade,
  key varchar(60) not null,
  name varchar(120) not null,
  description varchar(300),
  is_system boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists roles_tenant_key_uq on roles (tenant_id, key) where tenant_id is not null;
create index if not exists roles_tenant_idx on roles (tenant_id);

create table if not exists role_permissions (
  role_id uuid not null references roles(id) on delete cascade,
  permission_code varchar(100) not null references permissions(code) on delete cascade,
  primary key (role_id, permission_code)
);

create table if not exists role_assignments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role_id uuid not null references roles(id) on delete restrict,
  scope_type varchar(20) not null check (scope_type in ('own', 'group', 'department', 'tenant')),
  scope_id uuid,
  is_active boolean not null default true,
  assigned_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint role_assignments_scope_ck check (
    (scope_type in ('tenant', 'own') and scope_id is null)
    or (scope_type in ('group', 'department') and scope_id is not null)
  )
);
create index if not exists role_assignments_user_idx on role_assignments (tenant_id, user_id, is_active);
create unique index if not exists role_assignments_uq
  on role_assignments (user_id, role_id, scope_type, coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where is_active;

-- ---------------------------------------------------------------------------
-- Extend existing tables (nullable / defaulted only)
-- ---------------------------------------------------------------------------
alter table users add column if not exists is_active boolean not null default true;
alter table users add column if not exists deactivated_at timestamptz;

-- Existing `teams` are treated as support groups (tenant > department > group).
alter table teams add column if not exists department_id uuid references departments(id) on delete restrict;
alter table teams add column if not exists is_active boolean not null default true;
alter table teams add column if not exists updated_at timestamptz not null default now();

alter table team_members add column if not exists tenant_id uuid references tenants(id) on delete cascade;
alter table team_members add column if not exists is_active boolean not null default true;

alter table tickets add column if not exists department_id uuid references departments(id) on delete restrict;
alter table tickets add column if not exists group_id uuid references teams(id) on delete set null;
create index if not exists tickets_tenant_department_idx on tickets (tenant_id, department_id);
create index if not exists tickets_tenant_group_idx on tickets (tenant_id, group_id);

alter table sla_policies add column if not exists department_id uuid references departments(id) on delete restrict;
alter table sla_policies add column if not exists group_id uuid references teams(id) on delete set null;
alter table canned_replies add column if not exists department_id uuid references departments(id) on delete restrict;
alter table canned_replies add column if not exists group_id uuid references teams(id) on delete set null;
alter table automation_rules add column if not exists department_id uuid references departments(id) on delete restrict;
alter table automation_rules add column if not exists group_id uuid references teams(id) on delete set null;
alter table macros add column if not exists department_id uuid references departments(id) on delete restrict;
alter table macros add column if not exists group_id uuid references teams(id) on delete set null;
alter table tags add column if not exists department_id uuid references departments(id) on delete restrict;

alter table invite_tokens add column if not exists role_key varchar(60);
alter table invite_tokens add column if not exists scope_type varchar(20);
alter table invite_tokens add column if not exists scope_id uuid;

-- Categories (scoped like SLAs / canned replies). Existing tickets keep their free-text category value.
create table if not exists categories (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name varchar(100) not null,
  description varchar(300),
  department_id uuid references departments(id) on delete restrict,
  group_id uuid references teams(id) on delete set null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists categories_tenant_name_uq
  on categories (tenant_id, coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(group_id, '00000000-0000-0000-0000-000000000000'::uuid), name);

-- Department transfer log
create table if not exists ticket_transfers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  ticket_id uuid not null references tickets(id) on delete cascade,
  from_department_id uuid references departments(id) on delete set null,
  to_department_id uuid references departments(id) on delete set null,
  from_group_id uuid references teams(id) on delete set null,
  to_group_id uuid references teams(id) on delete set null,
  from_assignee_id uuid,
  to_assignee_id uuid,
  actor_id uuid,
  reason text,
  created_at timestamptz not null default now()
);
create index if not exists ticket_transfers_ticket_idx on ticket_transfers (ticket_id);

-- ---------------------------------------------------------------------------
-- Immutable audit log: rows can be appended, never updated or deleted.
-- Maintenance (restore / demo re-seed) must opt in explicitly via
-- `set_config('app.audit_maintenance', 'on', false)` in its own session.
-- ---------------------------------------------------------------------------
create or replace function audit_logs_block_mutation() returns trigger
language plpgsql as $$
begin
  if current_setting('app.audit_maintenance', true) = 'on' then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return null;
  end if;
  raise exception 'audit_logs is append-only (% rejected)', tg_op;
end;
$$;

drop trigger if exists audit_logs_no_mutation on audit_logs;
create trigger audit_logs_no_mutation
  before update or delete on audit_logs
  for each row execute function audit_logs_block_mutation();
