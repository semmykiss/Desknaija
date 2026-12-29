-- Ticket recipients: per-ticket requester email override, ticket CC list and
-- per-message recipient metadata so agents can see/edit who receives mail and
-- use Reply vs Reply All. Additive only; no existing behaviour changes.

alter table tickets add column if not exists requester_email varchar(320);
alter table tickets add column if not exists ccs jsonb not null default '[]'::jsonb;

alter table messages add column if not exists to_addresses jsonb not null default '[]'::jsonb;
alter table messages add column if not exists cc_addresses jsonb not null default '[]'::jsonb;

alter table channel_messages add column if not exists to_addresses jsonb not null default '[]'::jsonb;
alter table channel_messages add column if not exists cc_addresses jsonb not null default '[]'::jsonb;