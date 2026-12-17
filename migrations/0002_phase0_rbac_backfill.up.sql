/**
 * Phase 0 backfill — idempotent.
 *
 * Per tenant:
 *   1. creates the default department `General` (unrestricted, active)
 *   2. moves existing teams (groups) under the default department
 *   3. moves all existing staff users into the default department
 *   4. moves all existing tickets into the default department (group_id = team_id)
 *   5. seeds the default system roles and their permissions
 *   6. gives every existing user the least-privilege role that keeps their work
 *      going: owner / admin -> tenant_admin (tenant scope)
 *                 agent        -> agent (department scope = General)
 *                 customer     -> requester (own scope)
 *   7. enables the rbacV2 flag for the tenant
 *
 * Legacy columns (`users.role`, `tickets.team_id`) are left untouched.
 * Every insert is guarded so the script can be re-run safely.
 */

-- Permissions catalogue -------------------------------------------------------
insert into permissions (code, description, category) values
  ('platform.operate', 'Operate the service across tenants (no ticket content)', 'platform'),
  ('ticket.view', 'View and search tickets in scope', 'tickets'),
  ('ticket.create', 'Create tickets', 'tickets'),
  ('ticket.reply', 'Send public replies on tickets', 'tickets'),
  ('ticket.note', 'Add internal notes to tickets', 'tickets'),
  ('ticket.update', 'Change ticket subject, priority, type, category, tags, followers', 'tickets'),
  ('ticket.assign', 'Assign tickets to users and groups', 'tickets'),
  ('ticket.close', 'Resolve, close or reopen tickets', 'tickets'),
  ('ticket.transfer', 'Transfer tickets between departments / groups', 'tickets'),
  ('ticket.merge', 'Merge duplicate tickets (reserved for a later phase)', 'tickets'),
  ('chat.view', 'View live chat conversations and visitors', 'chat'),
  ('chat.reply', 'Reply in live chat conversations', 'chat'),
  ('chat.manage', 'Assign, resolve and convert live chat conversations', 'chat'),
  ('customer.view', 'View customer records', 'customers'),
  ('report.view', 'View analytics and reports', 'reports'),
  ('audit.view', 'View the audit log', 'audit'),
  ('kb.view', 'View knowledge base articles', 'knowledge'),
  ('kb.manage', 'Create, edit, publish or delete knowledge base articles', 'knowledge'),
  ('canned.view', 'View canned replies', 'canned'),
  ('canned.manage', 'Create, edit or delete canned replies', 'canned'),
  ('macro.view', 'View macros', 'macros'),
  ('macro.manage', 'Create, edit or delete macros', 'macros'),
  ('sla.view', 'View SLA policies', 'sla'),
  ('sla.manage', 'Create, edit or delete SLA policies', 'sla'),
  ('automation.view', 'View automation rules', 'automations'),
  ('automation.manage', 'Create, edit or delete automation rules', 'automations'),
  ('category.manage', 'Manage ticket categories', 'taxonomy'),
  ('tag.manage', 'Manage the tag library', 'taxonomy'),
  ('department.view', 'View departments', 'organisation'),
  ('department.manage', 'Create, edit and deactivate departments', 'organisation'),
  ('group.view', 'View groups (support teams)', 'organisation'),
  ('group.manage', 'Create, edit, deactivate groups and manage their members', 'organisation'),
  ('user.view', 'View workspace members', 'organisation'),
  ('user.manage', 'Invite, edit, deactivate and reactivate workspace members', 'organisation'),
  ('role.view', 'View roles, permissions and role assignments', 'organisation'),
  ('role.manage', 'Create roles and grant or revoke role assignments', 'organisation'),
  ('settings.view', 'View workspace settings', 'settings'),
  ('settings.manage', 'Change workspace settings', 'settings')
on conflict (code) do nothing;

-- Default department + memberships + role seeding ------------------------------
do $$
declare
  t record;
  dept_id uuid;
begin
  for t in select id, settings from tenants loop
    -- 1. default department
    select id into dept_id from departments where tenant_id = t.id and slug = 'general';
    if dept_id is null then
      insert into departments (tenant_id, name, slug, description)
      values (t.id, 'General', 'general', 'Default department created during Phase 0 migration')
      returning id into dept_id;
    end if;

    -- 2. existing teams become groups of the default department
    update teams set department_id = dept_id where tenant_id = t.id and department_id is null;

    -- 3a. staff memberships in the default department
    insert into user_departments (department_id, user_id, tenant_id)
    select dept_id, u.id, t.id from users u
    where u.tenant_id = t.id and u.role in ('owner', 'admin', 'agent')
    on conflict (department_id, user_id) do nothing;

    -- 3b. tenant_id on existing group memberships (scoped to this tenant's groups)
    update team_members tm set tenant_id = t.id
    from teams g
    where g.id = tm.team_id and g.tenant_id = t.id and tm.tenant_id is null;

    -- 4. tickets -> default department, group mirrors legacy team
    update tickets set department_id = dept_id where tenant_id = t.id and department_id is null;
    update tickets set group_id = team_id where tenant_id = t.id and group_id is null and team_id is not null;

    -- 5. default roles for this tenant
    insert into roles (tenant_id, key, name, description, is_system)
    select t.id, v.key, v.name, v.description, true
    from (values
      ('platform_admin', 'Platform admin', 'Operates the service. No access to ticket content by default.'),
      ('tenant_admin', 'Tenant admin', 'Administers this workspace: people, roles, settings and all support configuration.'),
      ('department_manager', 'Department manager', 'Manages tickets, groups, SLAs and automations within a department.'),
      ('group_supervisor', 'Group supervisor', 'Leads a support group: assigns, replies, closes and configures group-level responses.'),
      ('agent', 'Agent', 'Works tickets and chats in their groups and departments. No user or workspace administration.'),
      ('auditor', 'Auditor', 'Read-only access to tickets, reports, configuration and the audit trail.'),
      ('requester', 'Requester', 'Customer using the portal. No dashboard permissions.')
    ) as v(key, name, description)
    where not exists (select 1 from roles r where r.tenant_id = t.id and r.key = v.key);

    -- role -> permission bundles
    insert into role_permissions (role_id, permission_code)
    select r.id, p.code
    from roles r
    cross join permissions p
    where r.tenant_id = t.id
      and (
        (r.key = 'platform_admin' and p.code = 'platform.operate')
        or (r.key = 'tenant_admin' and p.code <> 'platform.operate')
        or (r.key = 'department_manager' and p.code in (
            'ticket.view','ticket.create','ticket.reply','ticket.note','ticket.update','ticket.assign','ticket.close','ticket.transfer',
            'chat.view','chat.reply','chat.manage','customer.view','report.view','kb.view','kb.manage','canned.view','canned.manage',
            'macro.view','macro.manage','sla.view','sla.manage','automation.view','automation.manage','category.manage','tag.manage',
            'department.view','group.view','group.manage','user.view','settings.view'))
        or (r.key = 'group_supervisor' and p.code in (
            'ticket.view','ticket.create','ticket.reply','ticket.note','ticket.update','ticket.assign','ticket.close','ticket.transfer',
            'chat.view','chat.reply','chat.manage','customer.view','report.view','kb.view','canned.view','canned.manage',
            'macro.view','macro.manage','sla.view','category.manage','tag.manage','department.view','group.view','user.view'))
        or (r.key = 'agent' and p.code in (
            'ticket.view','ticket.create','ticket.reply','ticket.note','ticket.update','ticket.assign','ticket.close','ticket.transfer',
            'chat.view','chat.reply','customer.view','kb.view','canned.view','canned.manage','macro.view','macro.manage',
            'sla.view','tag.manage','department.view','group.view','user.view'))
        or (r.key = 'auditor' and p.code in (
            'ticket.view','chat.view','customer.view','report.view','audit.view','kb.view','canned.view','macro.view',
            'sla.view','automation.view','department.view','group.view','user.view','role.view','settings.view'))
        or (r.key = 'requester' and false)
      )
    on conflict (role_id, permission_code) do nothing;

    -- 6. least-privilege role assignments for existing users
    insert into role_assignments (tenant_id, user_id, role_id, scope_type, scope_id)
    select t.id, u.id, r.id,
      case
        when u.role in ('owner', 'admin') then 'tenant'
        when u.role = 'agent' then 'department'
        when u.role = 'customer' then 'own'
        else 'own'
      end,
      case
        when u.role = 'agent' then dept_id
        else null
      end
    from users u
    join roles r on r.tenant_id = t.id and r.key = case
      when u.role in ('owner', 'admin') then 'tenant_admin'
      when u.role = 'agent' then 'agent'
      when u.role = 'customer' then 'requester'
      else 'requester'
    end
    where u.tenant_id = t.id
      and not exists (select 1 from role_assignments ra where ra.user_id = u.id and ra.tenant_id = t.id and ra.is_active);

    -- 7. enable the module flag for migrated tenants (rolled back by 0002.down.sql)
    update tenants
    set settings = coalesce(settings, '{}'::jsonb)
                   || jsonb_build_object('features', coalesce(settings->'features', '{}'::jsonb) || jsonb_build_object('rbacV2', true)),
        updated_at = now()
    where id = t.id;
  end loop;
end $$;
