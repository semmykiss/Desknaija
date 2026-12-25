-- Roll back Phase 2l platform owner console + licensing.

drop index if exists platform_audit_created_idx;
drop table if exists platform_audit_logs;
drop index if exists tenant_licenses_status_idx;
drop table if exists tenant_licenses;
drop table if exists platform_owners;
