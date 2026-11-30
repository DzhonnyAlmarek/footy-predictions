BEGIN;
ALTER TABLE cutover_auth.telegram_group_reminder_outbox
 DROP CONSTRAINT telegram_group_reminder_outbox_window_key_check,
 ADD CONSTRAINT telegram_group_reminder_outbox_window_key_check CHECK (
 CASE WHEN window_key IN ('24h','3h','30m') THEN true
 WHEN window_key ~ '^[1-9][0-9]{0,4}m$' THEN
  left(window_key,-1)::integer BETWEEN 5 AND 10080
  AND left(window_key,-1)::integer % 5 = 0
  AND left(window_key,-1)::integer NOT IN (30,180,1440)
 ELSE false END);
ALTER TABLE cutover_auth.telegram_reminder_outbox
 DROP CONSTRAINT telegram_reminder_outbox_window_key_check,
 ADD CONSTRAINT telegram_reminder_outbox_window_key_check CHECK (
 CASE WHEN window_key IN ('24h','3h','30m') THEN true
 WHEN window_key ~ '^[1-9][0-9]{0,4}m$' THEN
  left(window_key,-1)::integer BETWEEN 5 AND 10080
  AND left(window_key,-1)::integer % 5 = 0
  AND left(window_key,-1)::integer NOT IN (30,180,1440)
 ELSE false END);
COMMIT;
