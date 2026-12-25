-- Phase 4: self-serve billing & subscriptions built on the platform license engine.
-- Additive and reversible. Subscriptions, payment methods and invoices are
-- soft-disabled (status / is_active) - billing history is never hard-deleted.

create table if not exists billing_customers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null unique references tenants(id) on delete cascade,
  name varchar(200),
  email varchar(320),
  provider varchar(30) not null default 'mock',
  provider_ref varchar(120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists billing_payment_methods (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  brand varchar(30) not null,
  last4 varchar(4) not null,
  exp_month integer not null,
  exp_year integer not null,
  cardholder varchar(200),
  provider varchar(30) not null default 'mock',
  provider_ref varchar(120) not null,
  is_default boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists billing_payment_methods_tenant_idx on billing_payment_methods (tenant_id, is_active);

create table if not exists billing_subscriptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null unique references tenants(id) on delete cascade,
  plan varchar(30) not null,
  billing_cycle varchar(20) not null default 'monthly',
  status varchar(20) not null default 'active',
  price_ngn integer not null default 0,
  current_period_start timestamptz not null,
  current_period_end timestamptz not null,
  pending_plan varchar(30),
  pending_billing_cycle varchar(20),
  cancel_at_period_end boolean not null default false,
  cancelled_at timestamptz,
  dunning_attempts integer not null default 0,
  dunning_started_at timestamptz,
  dunning_next_attempt_at timestamptz,
  grace_ends_at timestamptz,
  last_payment_at timestamptz,
  last_invoice_id uuid,
  provider varchar(30) not null default 'mock',
  provider_ref varchar(120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists billing_subscriptions_status_idx on billing_subscriptions (status, current_period_end);
create index if not exists billing_subscriptions_dunning_idx on billing_subscriptions (dunning_next_attempt_at);

create table if not exists billing_invoices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  subscription_id uuid references billing_subscriptions(id) on delete set null,
  number varchar(40) not null unique,
  status varchar(20) not null default 'open',
  kind varchar(20) not null default 'subscription',
  currency varchar(3) not null default 'NGN',
  subtotal integer not null default 0,
  total integer not null default 0,
  amount_paid integer not null default 0,
  period_start timestamptz,
  period_end timestamptz,
  due_at timestamptz,
  paid_at timestamptz,
  description varchar(300),
  provider varchar(30) not null default 'mock',
  provider_ref varchar(120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists billing_invoices_tenant_idx on billing_invoices (tenant_id, created_at desc);
create index if not exists billing_invoices_status_idx on billing_invoices (status);

create table if not exists billing_invoice_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references billing_invoices(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete cascade,
  description varchar(300) not null,
  quantity integer not null default 1,
  unit_amount integer not null default 0,
  amount integer not null default 0,
  kind varchar(30) not null default 'plan',
  period_start timestamptz,
  period_end timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists billing_invoice_items_invoice_idx on billing_invoice_items (invoice_id);

create table if not exists billing_payments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  invoice_id uuid references billing_invoices(id) on delete set null,
  subscription_id uuid references billing_subscriptions(id) on delete set null,
  amount integer not null,
  status varchar(20) not null,
  provider varchar(30) not null default 'mock',
  provider_ref varchar(120),
  failure_reason varchar(300),
  attempt integer not null default 1,
  created_at timestamptz not null default now()
);

create index if not exists billing_payments_tenant_idx on billing_payments (tenant_id, created_at desc);

create table if not exists billing_checkout_sessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  plan varchar(30) not null,
  billing_cycle varchar(20) not null default 'monthly',
  amount integer not null,
  status varchar(20) not null default 'pending',
  provider varchar(30) not null default 'mock',
  provider_ref varchar(120),
  provider_payment_ref varchar(120),
  card_brand varchar(30),
  card_last4 varchar(4),
  card_exp_month integer,
  card_exp_year integer,
  cardholder varchar(200),
  subscription_id uuid references billing_subscriptions(id) on delete set null,
  invoice_id uuid references billing_invoices(id) on delete set null,
  last_error varchar(300),
  expires_at timestamptz not null,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists billing_checkout_tenant_idx on billing_checkout_sessions (tenant_id, created_at desc);

create table if not exists billing_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references tenants(id) on delete set null,
  provider varchar(30) not null default 'mock',
  provider_event_id varchar(160) not null unique,
  type varchar(80) not null,
  payload jsonb not null default '{}'::jsonb,
  result varchar(120),
  processed_at timestamptz,
  created_at timestamptz not null default now()
);

-- Billing permissions: workspace admins manage billing, auditors can view it.
insert into permissions (code, description, category) values
  ('billing.view', 'View the subscription, plan, invoices, usage and payment methods', 'billing'),
  ('billing.manage', 'Checkout, change or cancel the subscription, pay invoices and manage payment methods', 'billing')
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, p.code
from roles r
cross join permissions p
where r.is_system = true and r.key = 'tenant_admin'
  and p.code in ('billing.view', 'billing.manage')
on conflict (role_id, permission_code) do nothing;

insert into role_permissions (role_id, permission_code)
select r.id, 'billing.view'
from roles r
where r.is_system = true and r.key = 'auditor'
on conflict (role_id, permission_code) do nothing;
