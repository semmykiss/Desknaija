-- Roll back Phase 4 self-serve billing & subscriptions.

delete from role_permissions where permission_code in ('billing.view', 'billing.manage');

drop table if exists billing_events;
drop index if exists billing_checkout_tenant_idx;
drop table if exists billing_checkout_sessions;
drop index if exists billing_payments_tenant_idx;
drop table if exists billing_payments;
drop index if exists billing_invoice_items_invoice_idx;
drop table if exists billing_invoice_items;
drop index if exists billing_invoices_status_idx;
drop index if exists billing_invoices_tenant_idx;
drop table if exists billing_invoices;
drop index if exists billing_subscriptions_dunning_idx;
drop index if exists billing_subscriptions_status_idx;
drop table if exists billing_subscriptions;
drop index if exists billing_payment_methods_tenant_idx;
drop table if exists billing_payment_methods;
drop table if exists billing_customers;

delete from permissions where code in ('billing.view', 'billing.manage');
