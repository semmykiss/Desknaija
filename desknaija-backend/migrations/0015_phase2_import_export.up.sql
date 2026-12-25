-- Phase 2 (2h): bulk import / export ledger.
--
-- data_transfer_jobs: one row per import or export run. Imports record the
-- per-row outcome summary and validation errors so admins can review what was
-- created, updated or skipped; exports record the applied filters and row
-- count. Rows are tenant-scoped and retained as history.

create table if not exists data_transfer_jobs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  kind varchar(20) not null,
  entity varchar(40) not null,
  format varchar(10) not null default 'csv',
  filename varchar(255),
  status varchar(20) not null default 'completed',
  total_rows integer not null default 0,
  created_rows integer not null default 0,
  updated_rows integer not null default 0,
  skipped_rows integer not null default 0,
  errors jsonb not null default '[]',
  filters jsonb not null default '{}',
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists data_transfer_jobs_tenant_idx on data_transfer_jobs (tenant_id, created_at);
create index if not exists data_transfer_jobs_tenant_kind_idx on data_transfer_jobs (tenant_id, kind);

-- RBAC backfill: permission catalogue rows + grants on existing system roles.
insert into permissions (code, description, category) values
  ('data.export', 'Export workspace data to CSV or JSON', 'data'),
  ('data.import', 'Bulk import customers, tickets and knowledge base articles from CSV', 'data')
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, 'data.import'
from roles r
where r.is_system = true and r.key = 'tenant_admin'
on conflict (role_id, permission_code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, 'data.export'
from roles r
where r.is_system = true and r.key in ('tenant_admin', 'department_manager', 'auditor')
on conflict (role_id, permission_code) do nothing;
