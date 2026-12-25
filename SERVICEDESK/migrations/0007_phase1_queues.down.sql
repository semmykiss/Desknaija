-- Reverse of 0007_phase1_queues.up.sql. Drops only objects it created.

drop index if exists queues_tenant_idx;
drop table if exists queues;
