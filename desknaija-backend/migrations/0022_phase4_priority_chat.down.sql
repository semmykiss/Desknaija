-- Phase 4-B: Remove priority column from chat_conversations.
alter table chat_conversations drop column if exists priority;
