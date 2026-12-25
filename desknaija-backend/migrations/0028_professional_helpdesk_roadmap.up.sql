-- Professional helpdesk roadmap: companies (B2B accounts), editable ticket
-- statuses, guided chat flows, web forms and their permissions.
-- Additive and idempotent.

create table if not exists companies (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name varchar(200) not null,
  domain varchar(255),
  industry varchar(120),
  website varchar(500),
  email varchar(320),
  phone varchar(50),
  address varchar(500),
  city varchar(120),
  country varchar(120),
  notes text,
  is_active boolean not null default true,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists companies_tenant_idx on companies (tenant_id);
create unique index if not exists companies_tenant_name_idx on companies (tenant_id, name);

alter table customers add column if not exists company_id uuid references companies(id) on delete set null;
create index if not exists customers_company_idx on customers (company_id);

-- Editable ticket statuses. Built-in keys (open/pending/resolved/closed) are
-- seeded per tenant so labels, colours and order can be customised; each status
-- resolves to one of four workflow stages.
create table if not exists ticket_statuses (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  key varchar(60) not null,
  label varchar(80) not null,
  description varchar(300),
  stage varchar(20) not null default 'open',
  color varchar(20) not null default '#6366f1',
  position integer not null default 0,
  is_active boolean not null default true,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ticket_statuses_tenant_idx on ticket_statuses (tenant_id);
create unique index if not exists ticket_statuses_tenant_key_idx on ticket_statuses (tenant_id, key);

-- Tickets now store the status key as free-form text validated against the
-- tenant's status catalogue (custom keys allowed).
alter table tickets alter column status drop default;
alter table tickets alter column status type varchar(60) using status::text;
alter table tickets alter column status set default 'open';
drop type if exists ticket_status;

insert into ticket_statuses (tenant_id, key, label, stage, color, position, is_default)
select t.id, d.key, d.label, d.stage, d.color, d.position,
       (d.key = 'open')
from tenants t
cross join (
  values
    ('open', 'Open', 'open', '#0ea5e9', 0),
    ('pending', 'Pending', 'pending', '#f59e0b', 1),
    ('resolved', 'Resolved', 'resolved', '#10b981', 2),
    ('closed', 'Closed', 'closed', '#64748b', 3)
) as d(key, label, stage, color, position)
on conflict (tenant_id, key) do nothing;

-- Guided chat flows / answer-bot journeys for the public widget.
create table if not exists chat_flows (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name varchar(150) not null,
  description varchar(500),
  welcome_message varchar(500),
  nodes jsonb not null default '[]'::jsonb,
  is_active boolean not null default true,
  position integer not null default 0,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists chat_flows_tenant_idx on chat_flows (tenant_id, is_active, position);

-- Public web forms builder and ticket intake.
create table if not exists web_forms (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name varchar(150) not null,
  slug varchar(120) not null,
  description varchar(500),
  fields jsonb not null default '[]'::jsonb,
  settings jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  submission_count integer not null default 0,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists web_forms_tenant_idx on web_forms (tenant_id);
create unique index if not exists web_forms_tenant_slug_idx on web_forms (tenant_id, slug);

-- Permissions (catalogue + grants to existing system roles).
insert into permissions (code, category, description) values
  ('company.view', 'customers', 'View B2B companies / accounts and their contacts'),
  ('company.manage', 'customers', 'Create, edit and deactivate B2B companies / accounts'),
  ('form.view', 'customers', 'View public web forms and their submissions'),
  ('form.manage', 'customers', 'Create, edit, publish and delete public web forms')
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, g.code
from roles r
join (
  values
    ('tenant_admin', 'company.view'),
    ('tenant_admin', 'company.manage'),
    ('tenant_admin', 'form.view'),
    ('tenant_admin', 'form.manage'),
    ('department_manager', 'company.view'),
    ('department_manager', 'company.manage'),
    ('department_manager', 'form.view'),
    ('department_manager', 'form.manage'),
    ('group_supervisor', 'company.view'),
    ('group_supervisor', 'form.view'),
    ('agent', 'company.view'),
    ('agent', 'form.view'),
    ('auditor', 'company.view'),
    ('auditor', 'form.view')
) as g(role_key, code) on r.key = g.role_key
where r.tenant_id is not null and r.is_system = true
on conflict do nothing;
