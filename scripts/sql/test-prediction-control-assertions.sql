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


-- Telegram consent: an existing chat ID must never be reassigned to another user.
INSERT INTO cutover_auth.telegram_link_tokens(token_hash,user_id,expires_at)
VALUES (decode(repeat('ab',32),'hex'),'00000000-0000-4000-8000-000000000102',now()+interval '10 minutes');
WITH candidate AS (
  SELECT token_hash,user_id FROM cutover_auth.telegram_link_tokens
  WHERE token_hash=decode(repeat('ab',32),'hex') AND used_at IS NULL AND expires_at>now() FOR UPDATE
), preference AS (
  INSERT INTO cutover_auth.telegram_preferences(user_id,chat_id,enabled,linked_at,updated_at)
  SELECT c.user_id,123456789,true,now(),now() FROM candidate c
  WHERE NOT EXISTS (SELECT 1 FROM cutover_auth.telegram_preferences existing
    WHERE existing.chat_id=123456789 AND existing.user_id<>c.user_id)
  ON CONFLICT(user_id) DO UPDATE SET chat_id=EXCLUDED.chat_id,enabled=true,linked_at=now(),updated_at=now()
  WHERE NOT EXISTS (SELECT 1 FROM cutover_auth.telegram_preferences existing
    WHERE existing.chat_id=EXCLUDED.chat_id AND existing.user_id<>EXCLUDED.user_id)
  RETURNING user_id
)
UPDATE cutover_auth.telegram_link_tokens link SET used_at=now() FROM preference pref
WHERE link.token_hash=decode(repeat('ab',32),'hex') AND link.user_id=pref.user_id;

DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM cutover_auth.telegram_preferences
            WHERE user_id='00000000-0000-4000-8000-000000000102') THEN
   RAISE EXCEPTION 'Telegram chat stolen by another user';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM cutover_auth.telegram_link_tokens
                WHERE token_hash=decode(repeat('ab',32),'hex') AND used_at IS NULL) THEN
   RAISE EXCEPTION 'Invalid link attempt consumed the token';
 END IF;
END $$;

-- Opt-out must not be re-enabled by reminder creation.
UPDATE cutover_auth.telegram_preferences SET enabled=false WHERE user_id='00000000-0000-4000-8000-000000000101';
DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM cutover_auth.telegram_preferences WHERE enabled=true) THEN
   RAISE EXCEPTION 'Opt-out ignored';
 END IF;
END $$;


-- A valid /start in a new private chat links exactly once.
WITH candidate AS (
  SELECT token_hash,user_id FROM cutover_auth.telegram_link_tokens
  WHERE token_hash=decode(repeat('ab',32),'hex') AND used_at IS NULL AND expires_at>now() FOR UPDATE
), preference AS (
  INSERT INTO cutover_auth.telegram_preferences(user_id,chat_id,enabled,linked_at,updated_at)
  SELECT c.user_id,987654321,true,now(),now() FROM candidate c
  WHERE NOT EXISTS (SELECT 1 FROM cutover_auth.telegram_preferences existing
    WHERE existing.chat_id=987654321 AND existing.user_id<>c.user_id)
  ON CONFLICT(user_id) DO UPDATE SET chat_id=EXCLUDED.chat_id,enabled=true,linked_at=now(),updated_at=now()
  WHERE NOT EXISTS (SELECT 1 FROM cutover_auth.telegram_preferences existing
    WHERE existing.chat_id=EXCLUDED.chat_id AND existing.user_id<>EXCLUDED.user_id)
  RETURNING user_id
)
UPDATE cutover_auth.telegram_link_tokens link SET used_at=now() FROM preference pref
WHERE link.token_hash=decode(repeat('ab',32),'hex') AND link.user_id=pref.user_id;

DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM cutover_auth.telegram_preferences
                WHERE user_id='00000000-0000-4000-8000-000000000102'
                AND chat_id=987654321 AND enabled=true) THEN
   RAISE EXCEPTION 'Valid Telegram link was not attached';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM cutover_auth.telegram_link_tokens
                WHERE token_hash=decode(repeat('ab',32),'hex') AND used_at IS NOT NULL) THEN
   RAISE EXCEPTION 'Successfully used token can be replayed';
 END IF;
END $$;
