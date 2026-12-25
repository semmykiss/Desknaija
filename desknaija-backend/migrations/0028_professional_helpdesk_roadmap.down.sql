-- Revert the professional helpdesk roadmap schema additions.

delete from role_permissions
where permission_code in ('company.view', 'company.manage', 'form.view', 'form.manage');
delete from permissions
where code in ('company.view', 'company.manage', 'form.view', 'form.manage');

drop table if exists web_forms;
drop table if exists chat_flows;
drop table if exists ticket_statuses;

alter table customers drop column if exists company_id;
drop table if exists companies;

-- Restore the original status enum, collapsing custom statuses to 'open'.
create type ticket_status as enum ('open', 'pending', 'resolved', 'closed');
alter table tickets alter column status drop default;
alter table tickets alter column status type ticket_status using (
  case when status in ('open', 'pending', 'resolved', 'closed') then status::ticket_status else 'open'::ticket_status end
);
alter table tickets alter column status set default 'open';
