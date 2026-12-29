-- WhatsApp Cloud Phase 5: consent opt-outs, bot triage state support and
-- retention sweep indexing. Additive only; tenant isolation comes from
-- tenant_id + connection_id.

-- One row per contact per business-number connection recording WhatsApp
-- marketing consent. A whole-message STOP / UNSUBSCRIBE / OPT OUT inbound
-- sets opted_out_at; business-initiated sends (templates, after-hours
-- auto-replies, bot menu) are blocked while it is set. Customer-initiated
-- free-form replies inside the 24h window remain allowed.
create table if not exists whatsapp_consents (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  connection_id uuid not null references channel_connections(id) on delete cascade,
  wa_id varchar(50) not null,
  opted_out_at timestamptz,
  opted_out_message_id varchar(512),
  restored_at timestamptz,
  restored_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists whatsapp_consents_uq
  on whatsapp_consents (tenant_id, connection_id, wa_id);
create index if not exists whatsapp_consents_tenant_idx
  on whatsapp_consents (tenant_id, opted_out_at);

-- Retention sweeps resolve WhatsApp tickets past their retention window.
-- Partial index keeps the sweep cheap without indexing every ticket.
create index if not exists tickets_whatsapp_resolved_idx
  on tickets (resolved_at)
  where channel = 'whatsapp' and resolved_at is not null;

-- Bot triage state lives in tickets.metadata.whatsappBot (no new table):
-- { stage: "menu" | "collected" | "handed_off", unrecognized: number,
--   choice: { key, label } | null, updatedAt }.
