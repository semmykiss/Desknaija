-- Social media channels: tickets created from Facebook, Instagram and X
-- webhooks carry their own channel value on the existing ticket_channel enum.
-- Additive only; no table or column changes.

alter type ticket_channel add value if not exists 'facebook';
alter type ticket_channel add value if not exists 'instagram';
alter type ticket_channel add value if not exists 'x';
