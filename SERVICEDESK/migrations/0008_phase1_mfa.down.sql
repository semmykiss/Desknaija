-- Reverse of 0008_phase1_mfa.up.sql. Drops only columns it added.

alter table users drop column if exists mfa_enabled_at;
alter table users drop column if exists mfa_secret;
