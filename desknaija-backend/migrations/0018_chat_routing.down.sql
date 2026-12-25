-- Roll back Tier 2 live chat routing.

drop index if exists chat_routing_decisions_tenant_idx;
drop table if exists chat_routing_decisions;
drop table if exists chat_routing_cursors;
drop index if exists chat_routing_rules_tenant_idx;
drop table if exists chat_routing_rules;
