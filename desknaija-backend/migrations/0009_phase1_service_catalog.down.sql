-- Reverse of 0009_phase1_service_catalog.up.sql. Drops only objects it created.

alter table kb_articles drop column if exists category_id;
drop index if exists kb_categories_tenant_idx;
drop table if exists kb_categories;

drop index if exists tickets_tenant_service_idx;
alter table tickets drop column if exists service_id;
drop index if exists services_tenant_idx;
drop table if exists services;
