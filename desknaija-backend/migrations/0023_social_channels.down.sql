-- Revert social ticket channels. Existing social tickets fall back to chat so
-- the original enum shape can be restored, then the enum is rebuilt.

update tickets set channel = 'chat' where channel::text in ('facebook', 'instagram', 'x');

alter table tickets alter column channel drop default;
alter type ticket_channel rename to ticket_channel_social_old;
create type ticket_channel as enum ('email', 'portal', 'chat', 'call', 'whatsapp', 'api');
alter table tickets alter column channel type ticket_channel using channel::text::ticket_channel;
alter table tickets alter column channel set default 'portal';
drop type ticket_channel_social_old;
