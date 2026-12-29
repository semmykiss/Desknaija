-- Revert Phase 3 tables. Existing tickets, transfers and audit rows remain.
drop table if exists ticket_presence;
drop table if exists whatsapp_routing_decisions;
drop table if exists whatsapp_routing_cursors;
drop table if exists whatsapp_active_conversations;
