-- Phase 1 (1g): service catalogue + knowledge base categories.
--
-- services:      requestable offerings shown in the customer portal; a ticket
--                can reference the service it was filed for.
-- kb_categories: ordered categories for knowledge base articles (articles keep
--                their legacy free-text `category` for display compatibility).

create table if not exists services (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name varchar(150) not null,
  slug varchar(150) not null,
  description varchar(1000),
  department_id uuid references departments(id) on delete restrict,
  is_active boolean not null default true,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, slug)
);

create index if not exists services_tenant_idx on services (tenant_id);

alter table tickets add column if not exists service_id uuid references services(id) on delete set null;
create index if not exists tickets_tenant_service_idx on tickets (tenant_id, service_id);

create table if not exists kb_categories (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name varchar(120) not null,
  slug varchar(120) not null,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, slug)
);

create index if not exists kb_categories_tenant_idx on kb_categories (tenant_id);

alter table kb_articles add column if not exists category_id uuid references kb_categories(id) on delete set null;
