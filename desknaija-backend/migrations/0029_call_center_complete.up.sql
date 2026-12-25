-- Call center completion: generic SIP trunk integration (Nigeria-first),
-- provider-aware numbers, call timeline/notes/dispositions and recording refs.
-- Additive and idempotent.

create table if not exists sip_trunks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name varchar(150) not null,
  provider varchar(40) not null default 'generic_sip', -- generic_sip
  country varchar(2) not null default 'NG',
  sip_server varchar(255) not null,
  sip_port integer not null default 5060,
  transport varchar(10) not null default 'udp', -- udp | tcp | tls
  outbound_proxy varchar(255),
  auth_username varchar(150),
  /** AES-256-GCM ciphertext of the SIP auth password, never returned by the API. */
  auth_password text,
  /** Nigerian CLI / caller ID in E.164, e.g. +2348012345678. */
  caller_id varchar(30),
  did_numbers text[] not null default '{}',
  codec varchar(120) not null default 'opus,g711a,g711u',
  /** Optional HTTP SIP bridge (FreeSWITCH/Asterisk adapter) used to originate calls. */
  gateway_url varchar(500),
  /** AES-256-GCM ciphertext of the bridge bearer token. */
  gateway_secret text,
  /** HMAC-SHA256 secret the SIP bridge uses to sign inbound webhook events. */
  webhook_secret varchar(128),
  status varchar(20) not null default 'active', -- active | disabled
  settings jsonb not null default '{}'::jsonb,
  last_tested_at timestamptz,
  last_test_ok boolean,
  last_error text,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists sip_trunks_tenant_name_idx on sip_trunks (tenant_id, name);
create index if not exists sip_trunks_tenant_status_idx on sip_trunks (tenant_id, status);

alter table phone_numbers add column if not exists provider varchar(20) not null default 'twilio'; -- twilio | sip_trunk
alter table phone_numbers add column if not exists sip_trunk_id uuid references sip_trunks(id) on delete set null;
create index if not exists phone_numbers_sip_trunk_idx on phone_numbers (sip_trunk_id);

alter table call_log add column if not exists trunk_id uuid references sip_trunks(id) on delete set null;
alter table call_log add column if not exists handled_by uuid references users(id) on delete set null;
alter table call_log add column if not exists disposition varchar(40);
alter table call_log add column if not exists notes text;
alter table call_log add column if not exists ended_at timestamptz;
create index if not exists call_log_trunk_idx on call_log (trunk_id);

create table if not exists call_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  call_log_id uuid not null references call_log(id) on delete cascade,
  type varchar(40) not null,
  actor_id uuid references users(id) on delete set null,
  actor_name varchar(200),
  detail text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists call_events_call_idx on call_events (tenant_id, call_log_id, created_at);
