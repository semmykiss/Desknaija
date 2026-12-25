-- Remove live chat fork/reply links. Existing conversations and messages stay.

drop index if exists chat_messages_reply_to_idx;
drop index if exists chat_conversations_forked_from_idx;

alter table chat_messages
  drop column if exists reply_to_message_id;

alter table chat_conversations
  drop column if exists forked_from_message_id,
  drop column if exists forked_from_conversation_id;
