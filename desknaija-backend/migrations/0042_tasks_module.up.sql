-- Tasks module: workspace-wide tasks that can be linked to a ticket, customer
-- or company ("cases"), assigned to an agent and/or a department/group,
-- monitored through status, priority, due dates, checklists and a comment /
-- activity feed. Additive only.

create table if not exists tasks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  title varchar(300) not null,
  description text,
  status varchar(20) not null default 'open',
  priority varchar(20) not null default 'medium',
  case_type varchar(30) not null default 'general',
  ticket_id uuid references tickets(id) on delete set null,
  customer_id uuid references customers(id) on delete set null,
  company_id uuid references companies(id) on delete set null,
  assignee_id uuid references users(id) on delete set null,
  department_id uuid references departments(id) on delete set null,
  group_id uuid references teams(id) on delete set null,
  checklist jsonb not null default '[]'::jsonb,
  due_at timestamptz,
  completed_at timestamptz,
  completed_by uuid references users(id) on delete set null,
  created_by uuid references users(id) on delete set null,
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists tasks_tenant_idx on tasks (tenant_id);
create index if not exists tasks_status_idx on tasks (tenant_id, status);
create index if not exists tasks_assignee_idx on tasks (tenant_id, assignee_id);
create index if not exists tasks_department_idx on tasks (tenant_id, department_id);
create index if not exists tasks_due_idx on tasks (tenant_id, due_at);
create index if not exists tasks_ticket_idx on tasks (ticket_id);
create index if not exists tasks_customer_idx on tasks (customer_id);
create index if not exists tasks_company_idx on tasks (company_id);

create table if not exists task_comments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  task_id uuid not null references tasks(id) on delete cascade,
  author_id uuid references users(id) on delete set null,
  author_name varchar(200),
  body text not null,
  is_system boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists task_comments_task_idx on task_comments (task_id, created_at);
create index if not exists task_comments_tenant_idx on task_comments (tenant_id);

-- Task permissions in the catalogue + grants to existing system roles.
insert into permissions (code, category, description) values
  ('task.view', 'tasks', 'View tasks in scope'),
  ('task.create', 'tasks', 'Create tasks'),
  ('task.manage', 'tasks', 'Edit, assign, complete and delete tasks')
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, g.code
from roles r
join (
  values
    ('tenant_admin', 'task.view'),
    ('tenant_admin', 'task.create'),
    ('tenant_admin', 'task.manage'),
    ('department_manager', 'task.view'),
    ('department_manager', 'task.create'),
    ('department_manager', 'task.manage'),
    ('group_supervisor', 'task.view'),
    ('group_supervisor', 'task.create'),
    ('group_supervisor', 'task.manage'),
    ('agent', 'task.view'),
    ('agent', 'task.create'),
    ('agent', 'task.manage'),
    ('auditor', 'task.view')
) as g(role_key, code) on r.key = g.role_key
where r.tenant_id is not null and r.is_system = true
on conflict do nothing;
