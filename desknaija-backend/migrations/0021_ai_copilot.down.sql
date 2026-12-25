-- Roll back Phase 4-A AI copilot.

delete from role_permissions where permission_code = 'ai.use';
delete from permissions where code = 'ai.use';

drop index if exists ai_interactions_user_idx;
drop index if exists ai_interactions_tenant_idx;
drop table if exists ai_interactions;
