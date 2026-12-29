-- Revert Phase 4 additions. Existing tickets/messages/attachments remain.
drop table if exists whatsapp_status_updates;
drop table if exists whatsapp_media_jobs;

alter table whatsapp_messages
  drop column if exists media_error,
  drop column if exists media_status,
  drop column if exists media_attachment_id,
  drop column if exists template_parameters,
  drop column if exists template_language,
  drop column if exists template_name,
  drop column if exists template_id,
  drop column if exists message_id;

drop table if exists whatsapp_templates;
