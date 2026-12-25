-- Professional helpdesk uplift: ticket tasks, time tracking and custom modules.
-- Additive only: new tables, indexes and customisation permissions.

create table if not exists ticket_tasks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  ticket_id uuid not null references tickets(id) on delete cascade,
  title varchar(300) not null,
  notes text,
  assignee_id uuid references users(id) on delete set null,
  due_at timestamptz,
  done boolean not null default false,
  done_at timestamptz,
  done_by uuid references users(id) on delete set null,
  position integer not null default 0,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ticket_tasks_ticket_idx on ticket_tasks (ticket_id);
create index if not exists ticket_tasks_tenant_idx on ticket_tasks (tenant_id);

create table if not exists ticket_time_entries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  ticket_id uuid not null references tickets(id) on delete cascade,
  user_id uuid references users(id) on delete set null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  minutes integer not null default 0,
  billable boolean not null default true,
  note varchar(500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ticket_time_ticket_idx on ticket_time_entries (ticket_id);
create index if not exists ticket_time_tenant_idx on ticket_time_entries (tenant_id);
create index if not exists ticket_time_user_idx on ticket_time_entries (tenant_id, user_id);

create table if not exists custom_modules (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name varchar(100) not null,
  slug varchar(100) not null,
  description varchar(500),
  icon varchar(40) not null default 'database',
  fields jsonb not null default '[]'::jsonb,
  is_active boolean not null default true,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists custom_modules_tenant_idx on custom_modules (tenant_id);
create unique index if not exists custom_modules_tenant_slug_idx on custom_modules (tenant_id, slug);

create table if not exists custom_module_records (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  module_id uuid not null references custom_modules(id) on delete cascade,
  title varchar(300) not null,
  data jsonb not null default '{}'::jsonb,
  customer_id uuid references customers(id) on delete set null,
  ticket_id uuid references tickets(id) on delete set null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists custom_module_records_tenant_idx on custom_module_records (tenant_id);
create index if not exists custom_module_records_module_idx on custom_module_records (module_id, updated_at);

-- Customisation permissions (catalogue + grants to existing system roles).
insert into permissions (code, category, description) values
  ('customize.manage', 'customization', 'Manage workspace industry presets, terminology and custom modules'),
  ('record.view', 'customization', 'View records in custom modules'),
  ('record.manage', 'customization', 'Create, edit and delete records in custom modules')
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, g.code
from roles r
join (
  values
    ('tenant_admin', 'customize.manage'),
    ('tenant_admin', 'record.view'),
    ('tenant_admin', 'record.manage'),
    ('department_manager', 'record.view'),
    ('department_manager', 'record.manage'),
    ('group_supervisor', 'record.view'),
    ('group_supervisor', 'record.manage'),
    ('agent', 'record.view'),
    ('agent', 'record.manage'),
    ('auditor', 'record.view')
) as g(role_key, code) on r.key = g.role_key
where r.tenant_id is not null and r.is_system = true
on conflict do nothing;
