-- Revert WhatsApp Cloud Phase 2 tables. Existing tickets/customers/messages
-- created from WhatsApp remain (channel = 'whatsapp'); only the dedicated
-- webhook inbox and WhatsApp message ledger are dropped.

drop table if exists whatsapp_messages;
drop table if exists whatsapp_webhook_events;
