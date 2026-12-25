-- Roll back Phase 2 (2g): drop workflow rules/runs, approval requests and permissions.

drop index if exists approval_requests_tenant_idx;
drop index if exists approval_requests_ticket_idx;
drop table if exists approval_requests;

drop index if exists workflow_runs_tenant_idx;
drop index if exists workflow_runs_workflow_idx;
drop table if exists workflow_runs;

drop index if exists workflow_tenant_idx;
drop table if exists workflow_rules;

delete from role_permissions
where permission_code in ('workflow.view', 'workflow.manage', 'approval.view', 'approval.request', 'approval.decide');

delete from permissions
where code in ('workflow.view', 'workflow.manage', 'approval.view', 'approval.request', 'approval.decide');
