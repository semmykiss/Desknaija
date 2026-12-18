-- Phase 1 (1f): TOTP multi-factor authentication (fallback for credentials
-- login; Entra ID handles MFA at the identity provider when SSO is used).
--
-- mfa_secret: base32-encoded TOTP secret (RFC 4226/6238). NULL when the user
--             has never enrolled.
-- mfa_enabled_at: set when enrollment is confirmed with a valid code; the
--             secret is only enforced at login once this is non-null.

alter table users add column if not exists mfa_secret varchar(64);
alter table users add column if not exists mfa_enabled_at timestamptz;
