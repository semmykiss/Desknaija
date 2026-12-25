-- Phase 1 (1c): ticket attachments with virus-scanning status.
--
-- Files live on disk (ATTACHMENT_DIR, default ./uploads); this table is the
-- metadata + scan ledger. Attachments are soft-deleted only (is_deleted) so
-- ticket history stays intact. scan_status: pending | clean | infected |
-- rejected (over limit / disallowed type) | failed (scanner error).

create table if not exists attachments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  ticket_id uuid not null references tickets(id) on delete cascade,
  message_id uuid references messages(id) on delete set null,
  uploader_id uuid references users(id) on delete set null,
  file_name varchar(255) not null,
  mime_type varchar(150) not null,
  size_bytes integer not null,
  sha256 varchar(64) not null,
  storage_key varchar(500) not null,
  scan_status varchar(20) not null default 'pending',
  scan_detail varchar(500),
  scanned_at timestamptz,
  is_deleted boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists attachments_ticket_idx on attachments (ticket_id);
create index if not exists attachments_tenant_idx on attachments (tenant_id);
create unique index if not exists attachments_storage_key_idx on attachments (storage_key);
