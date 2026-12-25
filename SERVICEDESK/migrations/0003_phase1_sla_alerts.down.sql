-- Reverse of 0003_phase1_sla_alerts.up.sql. Drops only objects it created.

drop index if exists sla_alerts_tenant_idx;
drop index if exists sla_alerts_ticket_kind_idx;
drop table if exists sla_alerts;
