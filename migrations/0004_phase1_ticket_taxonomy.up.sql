-- Phase 1 (1b): ticket taxonomy — editable ticket types + custom fields.
--
-- ticket_types:  per-tenant catalogue of ticket types. department_id null =
--                tenant-wide; otherwise the type only applies to that
--                department. `tickets.type` keeps storing the slug (column
--                widened below); the four built-in values are seeded so
--                existing tickets keep working.
-- custom_fields: per-tenant field definitions. Values live in the existing
--                tickets.custom_fields jsonb (no join table needed for Phase 1).
--
-- Everything is additive; the down migration drops only what it created.

create table if not exists ticket_types (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name varchar(100) not null,
  slug varchar(100) not null,
  description varchar(500),
  color varchar(20) not null default '#6366f1',
  is_active boolean not null default true,
  department_id uuid references departments(id) on delete restrict,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, slug)
);

create index if not exists ticket_types_tenant_idx on ticket_types (tenant_id);

create table if not exists custom_fields (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name varchar(120) not null,
  slug varchar(120) not null,
  field_type varchar(20) not null,
  options jsonb not null default '[]'::jsonb,
  help_text varchar(500),
  is_required boolean not null default false,
  is_active boolean not null default true,
  department_id uuid references departments(id) on delete restrict,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, slug)
);

create index if not exists custom_fields_tenant_idx on custom_fields (tenant_id);

-- Widen tickets.type so catalogue slugs fit (additive; values unchanged).
alter table tickets alter column type type varchar(60);

-- Seed the built-in types for every existing tenant (idempotent).
insert into ticket_types (tenant_id, name, slug, description, position)
select t.id, v.name, v.slug, v.description, v.position
from tenants t
cross join (values
  ('Question', 'question', 'General questions and how-to help', 0),
  ('Incident', 'incident', 'Something is broken or degraded', 1),
  ('Problem',  'problem',  'Ongoing issues needing root-cause work', 2),
  ('Feature',  'feature',  'Feature requests and enhancements', 3)
) as v(name, slug, description, position)
on conflict (tenant_id, slug) do nothing;
