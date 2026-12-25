-- Reverse of the Phase 0 backfill. Removes ONLY rows/values written by 0002.
-- Legacy tables (users, teams, tickets, team_members) are not touched.

-- Disable the module flag for every tenant
update tenants
set settings = coalesce(settings, '{}'::jsonb)
                 || jsonb_build_object('features', coalesce(settings->'features', '{}'::jsonb) || jsonb_build_object('rbacV2', false)),
    updated_at = now();

-- Remove role assignments created by the backfill and the tenant system roles
delete from role_assignments;
delete from role_permissions where role_id in (select id from roles where tenant_id is not null and is_system = true);
delete from roles where tenant_id is not null and is_system = true;

-- Remove seeded permissions
delete from permissions where code in (
  'platform.operate','ticket.view','ticket.create','ticket.reply','ticket.note','ticket.update','ticket.assign','ticket.close',
  'ticket.transfer','ticket.merge','chat.view','chat.reply','chat.manage','customer.view','report.view','audit.view','kb.view',
  'kb.manage','canned.view','canned.manage','macro.view','macro.manage','sla.view','sla.manage','automation.view','automation.manage',
  'category.manage','tag.manage','department.view','department.manage','group.view','group.manage','user.view','user.manage',
  'role.view','role.manage','settings.view','settings.manage'
);

-- Remove memberships and unlink legacy entities from the default department
delete from user_departments;
update tickets set group_id = null, department_id = null where department_id is not null or group_id is not null;
update teams set department_id = null where department_id is not null;
delete from departments where slug = 'general';
