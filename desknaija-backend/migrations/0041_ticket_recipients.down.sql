alter table channel_messages drop column if exists cc_addresses;
alter table channel_messages drop column if exists to_addresses;
alter table messages drop column if exists cc_addresses;
alter table messages drop column if exists to_addresses;
alter table tickets drop column if exists ccs;
alter table tickets drop column if exists requester_email;