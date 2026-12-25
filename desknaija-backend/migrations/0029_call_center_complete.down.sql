drop table if exists call_events;

drop index if exists call_log_trunk_idx;
alter table call_log
  drop column if exists ended_at,
  drop column if exists notes,
  drop column if exists disposition,
  drop column if exists handled_by,
  drop column if exists trunk_id;

drop index if exists phone_numbers_sip_trunk_idx;
alter table phone_numbers
  drop column if exists sip_trunk_id,
  drop column if exists provider;

drop index if exists sip_trunks_tenant_status_idx;
drop index if exists sip_trunks_tenant_name_idx;
drop table if exists sip_trunks;
