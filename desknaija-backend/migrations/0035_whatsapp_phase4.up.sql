-- WhatsApp Cloud Phase 4: template cache, delivery status ledger, inbound media
-- jobs, and links from the WhatsApp ledger to existing ticket messages/attachments.
-- Additive only; tenant isolation comes from tenant_id + connection_id.

create table if not exists whatsapp_templates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  connection_id uuid not null references channel_connections(id) on delete cascade,
  external_id varchar(200),
  name varchar(512) not null,
  language varchar(32) not null,
  category varchar(60),
  status varchar(40) not null default 'pending',
  parameter_format varchar(20),
  components jsonb not null default '[]',
  rejected_reason text,
  quality_score jsonb,
  is_active boolean not null default true,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists whatsapp_templates_name_uq
  on whatsapp_templates (tenant_id, connection_id, name, language);
create index if not exists whatsapp_templates_tenant_idx
  on whatsapp_templates (tenant_id, is_active, status, name);

alter table whatsapp_messages
  add column if not exists message_id uuid references messages(id) on delete set null,
  add column if not exists template_id uuid references whatsapp_templates(id) on delete set null,
  add column if not exists template_name varchar(512),
  add column if not exists template_language varchar(32),
  add column if not exists template_parameters jsonb,
  add column if not exists media_attachment_id uuid references attachments(id) on delete set null,
  add column if not exists media_status varchar(20),
  add column if not exists media_error varchar(500);

create index if not exists whatsapp_messages_message_idx
  on whatsapp_messages (message_id);
create index if not exists whatsapp_messages_template_idx
  on whatsapp_messages (template_id);
create index if not exists whatsapp_messages_media_attachment_idx
  on whatsapp_messages (media_attachment_id);

-- Durable inbound media download/storage jobs. One job per provider message id
-- per business-number connection so webhook retries cannot duplicate files.
create table if not exists whatsapp_media_jobs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  connection_id uuid not null references channel_connections(id) on delete cascade,
  ticket_id uuid references tickets(id) on delete set null,
  message_id uuid references messages(id) on delete set null,
  whatsapp_message_id uuid references whatsapp_messages(id) on delete set null,
  external_message_id varchar(512) not null,
  media_id varchar(512) not null,
  media_type varchar(30) not null,
  mime_type varchar(150),
  file_name varchar(255),
  file_size integer,
  caption text,
  status varchar(20) not null default 'pending',
  attempts integer not null default 0,
  error varchar(500),
  attachment_id uuid references attachments(id) on delete set null,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists whatsapp_media_jobs_message_uq
  on whatsapp_media_jobs (connection_id, external_message_id);
create index if not exists whatsapp_media_jobs_queue_idx
  on whatsapp_media_jobs (status, created_at);
create index if not exists whatsapp_media_jobs_tenant_idx
  on whatsapp_media_jobs (tenant_id, ticket_id);

-- One row per provider status transition (sent/delivered/read/failed) for a
-- known outbound message on a specific connection. Duplicate webhook retries
-- are absorbed by the unique key. "sent" is not a webhook status from Meta,
-- but is accepted idempotently if a provider sends it.
create table if not exists whatsapp_status_updates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  connection_id uuid not null references channel_connections(id) on delete cascade,
  webhook_event_id uuid references whatsapp_webhook_events(id) on delete set null,
  message_external_id varchar(512) not null,
  status varchar(20) not null,
  event_timestamp timestamptz,
  recipient_id varchar(50),
  errors jsonb,
  raw jsonb,
  created_at timestamptz not null default now()
);

create unique index if not exists whatsapp_status_updates_uq
  on whatsapp_status_updates (connection_id, message_external_id, status);
create index if not exists whatsapp_status_updates_tenant_idx
  on whatsapp_status_updates (tenant_id, message_external_id, created_at desc);
