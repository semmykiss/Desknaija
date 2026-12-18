-- Reverse of 0010_phase2_graph_email.up.sql. Drops only objects it created.

-- Removes the RBAC grant rows via role_permissions' ON DELETE CASCADE.
delete from permissions where code in ('channel.view', 'channel.manage');

alter table email_log drop column if exists provider;

drop index if exists channel_messages_internet_idx;
drop index if exists channel_messages_conversation_idx;
drop index if exists channel_messages_ticket_idx;
drop index if exists channel_messages_tenant_idx;
drop table if exists channel_messages;

drop index if exists channel_connections_status_idx;
drop index if exists channel_connections_tenant_idx;
drop table if exists channel_connections;
