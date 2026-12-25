-- Phase 2 (2g): workflow builder + approvals.
--
-- workflow_rules: multi-step successor to automation_rules - a trigger event,
--                 a nested condition group and an ordered step list.
-- workflow_runs:  one ledger row per rule execution (status + per-step results)
--                 so agents can see what fired and why.
-- approval_requests: ticket-linked approval requests (refunds, concessions,
--                 priority overrides...) with request/decide audit trail.

create table if not exists workflow_rules (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name varchar(200) not null,
  description varchar(300),
  event varchar(50) not null default 'ticket.created',
  conditions jsonb,
  steps jsonb not null default '[]'::jsonb,
  active boolean not null default true,
  position integer not null default 0,
  run_count integer not null default 0,
  department_id uuid references departments(id) on delete restrict,
  group_id uuid references teams(id) on delete set null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists workflow_tenant_idx on workflow_rules (tenant_id);

create table if not exists workflow_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  workflow_id uuid references workflow_rules(id) on delete set null,
  ticket_id uuid references tickets(id) on delete set null,
  event varchar(50) not null,
  status varchar(20) not null default 'completed',
  step_results jsonb not null default '[]'::jsonb,
  error text,
  created_at timestamptz not null default now()
);

create index if not exists workflow_runs_tenant_idx on workflow_runs (tenant_id, created_at);
create index if not exists workflow_runs_workflow_idx on workflow_runs (workflow_id);

create table if not exists approval_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  ticket_id uuid references tickets(id) on delete set null,
  title varchar(200) not null,
  reason text,
  amount numeric(12,2),
  status varchar(20) not null default 'pending',
  requested_by uuid references users(id) on delete set null,
  requested_at timestamptz not null default now(),
  expires_at timestamptz,
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  decision_note text
);

create index if not exists approval_requests_tenant_idx on approval_requests (tenant_id, status);
create index if not exists approval_requests_ticket_idx on approval_requests (ticket_id);

-- RBAC backfill: permission catalogue rows + grants on existing system roles.
insert into permissions (code, description, category) values
  ('workflow.view', 'View ticket workflows and their run history', 'workflows'),
  ('workflow.manage', 'Create, edit, test or delete ticket workflows', 'workflows'),
  ('approval.view', 'View approval requests on tickets', 'approvals'),
  ('approval.request', 'Request approvals on tickets', 'approvals'),
  ('approval.decide', 'Approve or reject approval requests', 'approvals')
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, p.code
from roles r
cross join permissions p
where r.is_system = true and r.key = 'tenant_admin'
  and p.code in ('workflow.view', 'workflow.manage', 'approval.view', 'approval.request', 'approval.decide')
on conflict (role_id, permission_code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, p.code
from roles r
cross join permissions p
where r.is_system = true and r.key = 'department_manager'
  and p.code in ('workflow.view', 'workflow.manage', 'approval.view', 'approval.request', 'approval.decide')
on conflict (role_id, permission_code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, p.code
from roles r
cross join permissions p
where r.is_system = true and r.key in ('group_supervisor', 'agent')
  and p.code in ('approval.view', 'approval.request')
on conflict (role_id, permission_code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, p.code
from roles r
cross join permissions p
where r.is_system = true and r.key = 'auditor'
  and p.code in ('workflow.view', 'approval.view')
on conflict (role_id, permission_code) do nothing;
