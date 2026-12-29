-- WhatsApp Cloud Phase 2: durable webhook inbox and message ledger.
-- Additive only. Tenant scope comes from the existing tenants table and
-- channel connections stay in channel_connections (type = 'whatsapp'); no
-- second desk or identity/ticket schema is introduced.

create table if not exists whatsapp_webhook_events (
  id uuid primary key default gen_random_uuid(),
  object varchar(40),
  field varchar(80),
  phone_number_id varchar(200),
  payload_sha256 varchar(64) not null,
  raw_body text not null,
  status varchar(20) not null default 'pending',
  attempts integer not null default 0,
  error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint whatsapp_webhook_events_status_chk
    check (status in ('pending', 'processing', 'processed', 'ignored', 'failed'))
);

create index if not exists whatsapp_webhook_events_status_idx
  on whatsapp_webhook_events (status, received_at);
create index if not exists whatsapp_webhook_events_phone_idx
  on whatsapp_webhook_events (phone_number_id);
create unique index if not exists whatsapp_webhook_events_payload_uq
  on whatsapp_webhook_events (payload_sha256);

create table if not exists whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  connection_id uuid not null references channel_connections(id) on delete cascade,
  ticket_id uuid references tickets(id) on delete set null,
  webhook_event_id uuid references whatsapp_webhook_events(id) on delete set null,
  external_id varchar(512),
  direction varchar(10) not null,
  message_type varchar(30) not null default 'text',
  from_wa_id varchar(50),
  to_wa_id varchar(50),
  bsuid varchar(120),
  body text,
  status varchar(20) not null default 'received',
  error text,
  attempts integer not null default 0,
  reply_to_external_id varchar(512),
  wa_timestamp timestamptz,
  pricing jsonb,
  raw jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint whatsapp_messages_direction_chk
    check (direction in ('inbound', 'outbound'))
);

create unique index if not exists whatsapp_messages_connection_external_uq
  on whatsapp_messages (connection_id, external_id);
create index if not exists whatsapp_messages_tenant_ticket_idx
  on whatsapp_messages (tenant_id, ticket_id, created_at);
create index if not exists whatsapp_messages_tenant_from_idx
  on whatsapp_messages (tenant_id, connection_id, from_wa_id, created_at);
create index if not exists whatsapp_messages_outbound_queue_idx
  on whatsapp_messages (status, created_at)
  where direction = 'outbound' and status in ('queued', 'failed');
