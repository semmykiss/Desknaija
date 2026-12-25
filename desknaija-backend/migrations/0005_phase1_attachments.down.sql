-- Reverse of 0005_phase1_attachments.up.sql. Drops only objects it created.
-- (Files on disk are not touched by migrations.)

drop index if exists attachments_storage_key_idx;
drop index if exists attachments_tenant_idx;
drop index if exists attachments_ticket_idx;
drop table if exists attachments;
