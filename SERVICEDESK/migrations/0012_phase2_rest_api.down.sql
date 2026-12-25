-- Reverse of 0012_phase2_rest_api.up.sql. Drops only objects it created.

-- Removes the RBAC grant rows via role_permissions' ON DELETE CASCADE.
delete from permissions where code in ('apikey.view', 'apikey.manage');

drop index if exists api_rate_limit_windows_window_idx;
drop table if exists api_rate_limit_windows;

drop index if exists api_idempotency_keys_expires_idx;
drop index if exists api_idempotency_keys_unique_idx;
drop table if exists api_idempotency_keys;

drop index if exists api_keys_tenant_idx;
drop table if exists api_keys;
