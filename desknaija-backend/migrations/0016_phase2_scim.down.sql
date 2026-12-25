-- Roll back Phase 2 (2f): drop SCIM tokens, external id columns and permissions.

drop index if exists scim_tokens_tenant_idx;
drop table if exists scim_tokens;

drop index if exists users_tenant_scim_external_idx;
drop index if exists teams_tenant_scim_external_idx;
alter table users drop column if exists scim_external_id;
alter table teams drop column if exists scim_external_id;

delete from role_permissions
where permission_code in ('scim.view', 'scim.manage');

delete from permissions
where code in ('scim.view', 'scim.manage');
