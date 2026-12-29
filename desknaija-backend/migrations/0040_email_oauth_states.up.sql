-- Single-use OAuth handshake state for support mailbox connections
-- (Microsoft 365, Google / Google Workspace and Zoho Mail). Additive only;
-- existing social OAuth states and mailbox channels keep working.

create table if not exists email_oauth_states (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  user_id uuid references users(id) on delete set null,
  provider varchar(30) not null,
  state_hash varchar(64) not null unique,
  code_verifier text,
  account jsonb not null default '{}'::jsonb,
  token_secret text,
  status varchar(20) not null default 'pending',
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists email_oauth_states_tenant_idx
  on email_oauth_states (tenant_id, status, created_at);
