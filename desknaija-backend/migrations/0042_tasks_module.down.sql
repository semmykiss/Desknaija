-- Revert the tasks module.
drop table if exists task_comments;
drop table if exists tasks;

delete from role_permissions where permission_code in ('task.view', 'task.create', 'task.manage');
delete from permissions where code in ('task.view', 'task.create', 'task.manage');
