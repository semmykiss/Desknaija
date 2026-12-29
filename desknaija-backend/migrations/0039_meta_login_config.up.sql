-- Optional Facebook Login for Business configuration id for the Meta provider
-- app. Additive only; existing rows keep using env/scopes when null.

alter table platform_provider_apps
  add column if not exists login_config_id varchar(500);
