-- Reverse of 0011_phase2_webhooks.up.sql. Drops only objects it created.

-- Removes the RBAC grant rows via role_permissions' ON DELETE CASCADE.
delete from permissions where code in ('webhook.view', 'webhook.manage');

drop index if exists webhook_deliveries_due_idx;
drop index if exists webhook_deliveries_webhook_idx;
drop index if exists webhook_deliveries_tenant_idx;
drop table if exists webhook_deliveries;

drop index if exists webhooks_tenant_status_idx;
drop index if exists webhooks_tenant_idx;
drop table if exists webhooks;
