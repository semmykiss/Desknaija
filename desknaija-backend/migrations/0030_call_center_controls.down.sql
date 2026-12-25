drop table if exists voicemail_messages;

alter table phone_numbers
  drop column if exists cost_per_minute_cents,
  drop column if exists monthly_spend_cap_cents,
  drop column if exists max_calls_per_day,
  drop column if exists max_calls_per_hour;
