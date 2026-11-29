-- Synthetic regression checks. Abort on any broken invariant.
DO $$
BEGIN
 IF (SELECT count(*) FROM cutover_auth.telegram_preferences) <> 0 THEN
   RAISE EXCEPTION 'subscriptions must be empty by default';
 END IF;
 IF (SELECT count(*) FROM footy_cutover.predictions WHERE match_id=445) <> 1 THEN
   RAISE EXCEPTION 'migration changed existing prediction rows';
 END IF;
END $$;
INSERT INTO cutover_auth.telegram_preferences(user_id,chat_id,enabled)
VALUES ('00000000-0000-4000-8000-000000000101',123456789,true);
INSERT INTO cutover_auth.telegram_reminder_outbox(match_id,user_id,window_key)
VALUES (445,'00000000-0000-4000-8000-000000000101','3h')
ON CONFLICT(match_id,user_id,window_key) DO NOTHING;
INSERT INTO cutover_auth.telegram_reminder_outbox(match_id,user_id,window_key)
VALUES (445,'00000000-0000-4000-8000-000000000101','3h')
ON CONFLICT(match_id,user_id,window_key) DO NOTHING;
DO $$
BEGIN
 IF (SELECT count(*) FROM cutover_auth.telegram_reminder_outbox) <> 1 THEN
  RAISE EXCEPTION 'outbox idempotency broken';
 END IF;
 IF (SELECT count(*) FROM footy_cutover.predictions WHERE match_id=445) <> 1 THEN
  RAISE EXCEPTION 'predictions mutated during test';
 END IF;
END $$;
