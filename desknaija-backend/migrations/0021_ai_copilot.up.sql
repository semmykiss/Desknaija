-- Phase 4-A: AI copilot (agent assist).
-- Additive and reversible. Every generation is logged for audit/cost
-- visibility; prompts and drafts are NOT stored, only metadata and KB source
-- ids. `ai.use` gates the module in addition to the `aiCopilot` feature flag.

create table if not exists ai_interactions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  user_id uuid references users(id) on delete set null,
  kind varchar(30) not null,
  entity_type varchar(30),
  entity_id uuid,
  provider varchar(30) not null default 'mock',
  model varchar(80),
  status varchar(20) not null default 'succeeded',
  error varchar(300),
  latency_ms integer,
  prompt_tokens integer,
  completion_tokens integer,
  source_count integer not null default 0,
  source_ids uuid[] not null default '{}',
  created_at timestamptz not null default now()
);

create index if not exists ai_interactions_tenant_idx on ai_interactions (tenant_id, created_at desc);
create index if not exists ai_interactions_user_idx on ai_interactions (tenant_id, user_id, created_at desc);

insert into permissions (code, description, category) values
  ('ai.use', 'Generate AI reply drafts, ticket summaries and knowledge-base answers (never auto-sent)', 'ai')
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, 'ai.use'
from roles r
where r.is_system = true
  and r.key in ('tenant_admin', 'department_manager', 'group_supervisor', 'agent')
on conflict (role_id, permission_code) do nothing;
