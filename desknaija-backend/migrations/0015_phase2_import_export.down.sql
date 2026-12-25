-- Roll back Phase 2 (2h): drop the import/export ledger and its permissions.

drop table if exists data_transfer_jobs;

delete from role_permissions
where permission_code in ('data.export', 'data.import');

delete from permissions
where code in ('data.export', 'data.import');
