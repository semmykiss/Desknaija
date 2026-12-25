-- Tier 2 live chat: per-tenant routing rules and round-robin state.
-- Additive, reversible; soft-disable on rules, no hard deletes of decisions.

create table if not exists chat_routing_rules (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name varchar(150) not null,
  description varchar(300),
  match_mode varchar(20) not null default 'any_match',
  keywords jsonb not null default '[]'::jsonb,
  url_pattern varchar(1000),
  department_id uuid references departments(id) on delete set null,
  group_id uuid references teams(id) on delete set null,
  strategy varchar(20) not null default 'round_robin',
  status varchar(20) not null default 'active',
  priority integer not null default 100,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists chat_routing_rules_tenant_idx on chat_routing_rules (tenant_id, status, priority);

create table if not exists chat_routing_cursors (
  rule_id uuid not null references chat_routing_rules(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete cascade,
  last_assigned_at timestamptz not null default now(),
  primary key (rule_id, user_id)
);

create table if not exists chat_routing_decisions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  conversation_id uuid references chat_conversations(id) on delete set null,
  rule_id uuid references chat_routing_rules(id) on delete set null,
  assignee_id uuid references users(id) on delete set null,
  reason varchar(300) not null,
  created_at timestamptz not null default now()
);

create index if not exists chat_routing_decisions_tenant_idx on chat_routing_decisions (tenant_id, created_at);
