-- Reverse of 0004_phase1_ticket_taxonomy.up.sql.
-- Drops only the objects this migration created. The tickets.type column is
-- intentionally left at varchar(60): narrowing it could fail (or truncate) if
-- a workspace created longer type slugs, and the extra width is harmless.

drop table if exists custom_fields;
drop table if exists ticket_types;
