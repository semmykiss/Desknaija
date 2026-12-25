drop table if exists agent_access_profiles;

alter table invite_tokens drop column if exists modules;
