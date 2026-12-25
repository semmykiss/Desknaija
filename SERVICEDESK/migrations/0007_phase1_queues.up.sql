-- Phase 1 (1e): shared queues.
--
-- A queue is a saved filter view shared with a department (or group), unlike
-- personal saved views. `filters` mirrors the ticket list filter keys
-- (status, priority, type, tag, assigneeId, channel, sort). department_id null
-- = tenant-wide queue; otherwise it is scoped like other Phase 0 resources.

create table if not exists queues (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name varchar(150) not null,
  description varchar(300),
  department_id uuid references departments(id) on delete restrict,
  group_id uuid references teams(id) on delete set null,
  filters jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  position integer not null default 0,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists queues_tenant_idx on queues (tenant_id);
