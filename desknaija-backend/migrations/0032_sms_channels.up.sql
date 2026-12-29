-- SMS channels: tickets created or replied through an SMS gateway (TextBee or
-- a generic HTTP SMS provider) carry the `sms` channel value on the existing
-- ticket_channel enum.
-- Additive only; no table or column changes (connection config lives in the
-- existing channel_connections.config jsonb and credentials in `secret`).

alter type ticket_channel add value if not exists 'sms';
