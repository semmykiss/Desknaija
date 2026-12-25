-- Call center controls: per-number outbound rate limits and spend caps,
-- voicemail with transcription, and browser softphone readiness.
-- Additive and idempotent.

-- Per-number outbound dial policy. Null limits = unlimited.
alter table phone_numbers add column if not exists max_calls_per_hour integer;
alter table phone_numbers add column if not exists max_calls_per_day integer;
alter table phone_numbers add column if not exists monthly_spend_cap_cents integer;
alter table phone_numbers add column if not exists cost_per_minute_cents integer not null default 0;

create table if not exists voicemail_messages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  call_log_id uuid not null references call_log(id) on delete cascade,
  phone_number_id uuid references phone_numbers(id) on delete set null,
  trunk_id uuid references sip_trunks(id) on delete set null,
  from_number varchar(30),
  duration_seconds integer,
  -- Provider recording id: Twilio RecordingSid or SIP bridge recording id.
  recording_sid varchar(128),
  -- Legacy/display reference only; media is always fetched server-side.
  recording_url text,
  transcript text,
  transcript_status varchar(20) not null default 'pending', -- pending | completed | unavailable | failed
  transcript_provider varchar(40),
  transcript_model varchar(120),
  transcript_error text,
  status varchar(20) not null default 'new', -- new | read | archived
  heard_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists voicemail_messages_tenant_idx on voicemail_messages (tenant_id, status, created_at);
create index if not exists voicemail_messages_call_idx on voicemail_messages (call_log_id);
create unique index if not exists voicemail_messages_recording_idx
  on voicemail_messages (tenant_id, recording_sid)
  where recording_sid is not null;
