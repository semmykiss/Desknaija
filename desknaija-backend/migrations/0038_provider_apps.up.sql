-- Deployment-level OAuth provider apps configured by platform owners.
-- Secrets are encrypted with APP_ENCRYPTION_KEY before storage. Additive only;
-- existing connections and env-based configuration keep working.

create table if not exists platform_provider_apps (
  id uuid primary key default gen_random_uuid(),
  provider varchar(20) not null unique,
  client_id varchar(500) not null,
  client_secret text not null,
  verify_token text,
  updated_by uuid references platform_owners(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
