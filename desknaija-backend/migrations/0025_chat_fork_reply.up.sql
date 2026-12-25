-- Live chat agent side: conversation forks and quoted replies.
-- Additive only: nullable links on existing conversation/message rows.

alter table chat_conversations
  add column if not exists forked_from_conversation_id uuid references chat_conversations(id) on delete set null,
  add column if not exists forked_from_message_id uuid references chat_messages(id) on delete set null;

alter table chat_messages
  add column if not exists reply_to_message_id uuid references chat_messages(id) on delete set null;

create index if not exists chat_conversations_forked_from_idx
  on chat_conversations(tenant_id, forked_from_conversation_id);

create index if not exists chat_messages_reply_to_idx
  on chat_messages(reply_to_message_id);
