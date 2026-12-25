-- Revert ticket tasks, time tracking and custom modules.

drop table if exists custom_module_records;
drop table if exists custom_modules;
drop table if exists ticket_time_entries;
drop table if exists ticket_tasks;

delete from role_permissions where permission_code in ('customize.manage', 'record.view', 'record.manage');
delete from permissions where code in ('customize.manage', 'record.view', 'record.manage');
