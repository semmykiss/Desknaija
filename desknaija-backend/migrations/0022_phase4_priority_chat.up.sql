-- Phase 4-B: Priority per conversation.
-- Add a priority field to chat_conversations so agents can assign
-- low / medium / high / urgent when transferring or converting a chat.

alter table chat_conversations add column if not exists priority varchar(20) default 'medium';

update chat_conversations set priority = 'medium' where priority is null;
