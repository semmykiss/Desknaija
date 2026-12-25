-- OAuth connection flow for social channels (Facebook Pages, Instagram
-- Business, X), matching how Zoho Social connects accounts: a signed state
-- and short-lived PKCE verifier are kept server-side while the user is at the
-- provider, and the encrypted grant waits for account selection.

create table if not exists social_oauth_states (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  user_id uuid references users(id) on delete set null,
  platform varchar(20) not null,
  state_hash varchar(64) not null,
  code_verifier text,
  accounts jsonb not null default '[]'::jsonb,
  token_secret text,
  status varchar(20) not null default 'pending',
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists social_oauth_states_state_hash_uq
  on social_oauth_states(state_hash);
create index if not exists social_oauth_states_tenant_idx
  on social_oauth_states(tenant_id, status, created_at desc);
