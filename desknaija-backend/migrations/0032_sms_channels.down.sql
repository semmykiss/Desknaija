-- Revert SMS ticket channels. Existing SMS tickets fall back to chat so the
-- previous enum shape can be restored, then the enum is rebuilt (keeping the
-- social channel values added by migration 0023).

update tickets set channel = 'chat' where channel::text = 'sms';

alter table tickets alter column channel drop default;
alter type ticket_channel rename to ticket_channel_sms_old;
create type ticket_channel as enum ('email', 'portal', 'chat', 'call', 'whatsapp', 'api', 'facebook', 'instagram', 'x');
alter table tickets alter column channel type ticket_channel using channel::text::ticket_channel;
alter table tickets alter column channel set default 'portal';
drop type ticket_channel_sms_old;
