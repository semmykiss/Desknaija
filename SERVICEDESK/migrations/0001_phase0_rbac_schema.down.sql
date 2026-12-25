-- Reverse of 0001_phase0_rbac_schema.up.sql.
-- Drops ONLY objects that migration created. No legacy column/table is touched.

drop trigger if exists audit_logs_no_mutation on audit_logs;
drop function if exists audit_logs_block_mutation();

drop table if exists ticket_transfers;
drop table if exists categories;

alter table invite_tokens drop column if exists scope_id;
alter table invite_tokens drop column if exists scope_type;
alter table invite_tokens drop column if exists role_key;

alter table tags drop column if exists department_id;
alter table macros drop column if exists group_id;
alter table macros drop column if exists department_id;
alter table automation_rules drop column if exists group_id;
alter table automation_rules drop column if exists department_id;
alter table canned_replies drop column if exists group_id;
alter table canned_replies drop column if exists department_id;
alter table sla_policies drop column if exists group_id;
alter table sla_policies drop column if exists department_id;

drop index if exists tickets_tenant_group_idx;
drop index if exists tickets_tenant_department_idx;
alter table tickets drop column if exists group_id;
alter table tickets drop column if exists department_id;

alter table team_members drop column if exists is_active;
alter table team_members drop column if exists tenant_id;

alter table teams drop column if exists updated_at;
alter table teams drop column if exists is_active;
alter table teams drop column if exists department_id;

alter table users drop column if exists deactivated_at;
alter table users drop column if exists is_active;

drop table if exists role_assignments;
drop table if exists role_permissions;
drop table if exists roles;
drop table if exists permissions;
drop table if exists user_departments;
drop table if exists departments;
