-- Phase 3 (call center): cloud telephony with local numbers, IVR menus and
-- consented call recording, unified with tickets and chat.
--
-- All tables are additive and tenant-scoped. Nothing is hard-deleted:
-- phone numbers and IVR menus are soft-disabled (status = 'disabled').
-- Call recordings are retained only when consent was captured, and can be
-- soft-released via status = 'deleted' (the row + audit history remain).

create table if not exists phone_numbers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  /** E.164 number, e.g. +2348012345678. Unique per tenant. */
  e164 varchar(30) not null,
  friendly_name varchar(150),
  /** Twilio IncomingPhoneNumber SID. Never a secret. */
  twilio_sid varchar(64),
  status varchar(20) not null default 'active', -- active | disabled
  /** IVR menu to route inbound calls to (nullable = default greeting). */
  ivr_menu_id uuid,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists phone_numbers_tenant_e164_idx on phone_numbers (tenant_id, e164);

create table if not exists ivr_menus (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name varchar(150) not null,
  /** Greeting text (TTS) or a media URL. */
  greeting text not null,
  /** Ordered keypress routes: { "1": { "type": "ticket"|"department"|"hangup"|"menu", "target": "..." } }. */
  routes jsonb not null default '{}',
  /** Fallback route when no/invalid input. */
  fallback jsonb not null default '{"type":"hangup"}'::jsonb,
  status varchar(20) not null default 'active', -- active | disabled
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ivr_menus_tenant_idx on ivr_menus (tenant_id, status);

-- Link phone numbers to their default IVR menu (added after ivr_menus exists).
-- Idempotent: only add the FK when it does not already exist.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'phone_numbers_ivr_menu_fk' and conrelid = 'phone_numbers'::regclass
  ) then
    alter table phone_numbers add constraint phone_numbers_ivr_menu_fk
      foreign key (ivr_menu_id) references ivr_menus(id) on delete set null;
  end if;
end $$;

create table if not exists call_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  phone_number_id uuid references phone_numbers(id) on delete set null,
  /** Twilio Call SID — idempotency key for webhook retries. */
  call_sid varchar(64) not null,
  direction varchar(10) not null, -- inbound | outbound
  from_number varchar(30),
  to_number varchar(30),
  status varchar(30) not null default 'queued',
  duration_seconds integer,
  /** True only after the caller explicitly consented to recording. */
  recording_consent boolean not null default false,
  consent_at timestamptz,
  /** Unified with tickets/chat. */
  ticket_id uuid references tickets(id) on delete set null,
  conversation_id uuid,
  customer_id uuid references customers(id) on delete set null,
  ivr_menu_id uuid references ivr_menus(id) on delete set null,
  ivr_path text[] not null default '{}',
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists call_log_tenant_sid_idx on call_log (tenant_id, call_sid);
create index if not exists call_log_tenant_created_idx on call_log (tenant_id, created_at);
create index if not exists call_log_ticket_idx on call_log (ticket_id);

create table if not exists call_recordings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  call_log_id uuid not null references call_log(id) on delete cascade,
  /** Twilio Recording SID. */
  recording_sid varchar(64) not null,
  /** Storage reference (URL or object key); never a credential. */
  storage_ref text,
  duration_seconds integer,
  status varchar(20) not null default 'available', -- available | deleted (soft release)
  created_at timestamptz not null default now()
);

create unique index if not exists call_recordings_sid_idx on call_recordings (tenant_id, recording_sid);

-- RBAC backfill: call.view / call.manage on existing system roles.
insert into permissions (code, description, category) values
  ('call.view', 'View phone numbers, IVR menus, call logs and recordings', 'calls'),
  ('call.manage', 'Configure numbers/IVR, place calls and release recordings', 'calls')
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, 'call.manage'
from roles r
where r.is_system = true and r.key in ('tenant_admin', 'department_manager')
on conflict (role_id, permission_code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, 'call.view'
from roles r
where r.is_system = true and r.key in ('tenant_admin', 'department_manager', 'group_supervisor', 'agent', 'auditor')
on conflict (role_id, permission_code) do nothing;
