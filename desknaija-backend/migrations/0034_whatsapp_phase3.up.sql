-- WhatsApp Cloud Phase 3: durable routing, active-conversation uniqueness,
-- assignment audit and durable agent collision presence.
-- Additive only; reuses existing tenants/users/tickets/channel_connections.

-- One active WhatsApp conversation per (tenant, business-number connection,
-- customer WhatsApp id). Claimed atomically before a ticket is created and
-- released when the ticket reaches resolved/closed. ticket_id is nullable
-- only during the short claim -> ticket insert window.
create table if not exists whatsapp_active_conversations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  connection_id uuid not null references channel_connections(id) on delete cascade,
  wa_id varchar(50) not null,
  ticket_id uuid references tickets(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint whatsapp_active_conversations_key_uq
    unique (tenant_id, connection_id, wa_id)
);

create unique index if not exists whatsapp_active_conversations_ticket_uq
  on whatsapp_active_conversations (ticket_id)
  where ticket_id is not null;
create index if not exists whatsapp_active_conversations_ticket_idx
  on whatsapp_active_conversations (ticket_id);

-- Durable round-robin cursor per tenant + business-number connection.
create table if not exists whatsapp_routing_cursors (
  tenant_id uuid not null references tenants(id) on delete cascade,
  connection_id uuid not null references channel_connections(id) on delete cascade,
  last_assigned_user_id uuid references users(id) on delete set null,
  last_assigned_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, connection_id)
);

-- Append-only routing decision log for audits / supervisor visibility.
create table if not exists whatsapp_routing_decisions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  connection_id uuid not null references channel_connections(id) on delete cascade,
  ticket_id uuid references tickets(id) on delete set null,
  strategy varchar(20) not null,
  outcome varchar(20) not null,
  reason varchar(40) not null,
  assignee_id uuid references users(id) on delete set null,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now(),
  constraint whatsapp_routing_decisions_outcome_chk
    check (outcome in ('assigned', 'unassigned'))
);
create index if not exists whatsapp_routing_decisions_tenant_idx
  on whatsapp_routing_decisions (tenant_id, created_at desc);
create index if not exists whatsapp_routing_decisions_ticket_idx
  on whatsapp_routing_decisions (ticket_id, created_at desc);

-- Durable per-ticket staff presence (survives restarts and works across
-- multiple app instances). Rows older than the presence TTL are ignored.
create table if not exists ticket_presence (
  ticket_id uuid not null references tickets(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete cascade,
  user_name varchar(200) not null,
  replying boolean not null default false,
  last_seen_at timestamptz not null default now(),
  primary key (ticket_id, user_id)
);
create index if not exists ticket_presence_ticket_seen_idx
  on ticket_presence (ticket_id, last_seen_at desc);
