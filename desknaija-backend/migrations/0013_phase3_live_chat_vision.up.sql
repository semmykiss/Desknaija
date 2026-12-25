-- Phase 3 (live chat vision): proactive engagement triggers and agent availability.
--
-- chat_engagement_triggers: per-tenant rules that decide when the widget should
--   proactively invite a visitor to chat (time on page, scroll depth, exit
--   intent, page view count, or a matching page URL pattern).
--   Soft-disable via status = 'disabled'; never hard-deleted.
--
-- Availability states are stored on users.availability (already a varchar):
--   online | away | busy | in_meeting | focus
-- No schema change needed for that column.

create table if not exists chat_engagement_triggers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name varchar(150) not null,
  kind varchar(30) not null, -- time_on_page | scroll_depth | exit_intent | page_views | url_match
  status varchar(20) not null default 'active', -- active | disabled
  config jsonb not null default '{}',
  message varchar(500) not null default 'Need a hand? We''re here to help.',
  priority integer not null default 100,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists chat_engagement_triggers_tenant_idx
  on chat_engagement_triggers (tenant_id, status, priority);

-- Per-visitor record of which triggers have already fired (dedupe / one-shot
-- behaviour), keyed by visitor + trigger + optional page URL.
create table if not exists chat_engagement_fires (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  trigger_id uuid not null references chat_engagement_triggers(id) on delete cascade,
  visitor_id uuid not null references chat_visitors(id) on delete cascade,
  page_url varchar(1000),
  created_at timestamptz not null default now()
);

create unique index if not exists chat_engagement_fires_unique_idx
  on chat_engagement_fires (trigger_id, visitor_id, coalesce(page_url, ''));

create index if not exists chat_engagement_fires_visitor_idx
  on chat_engagement_fires (visitor_id, created_at);
