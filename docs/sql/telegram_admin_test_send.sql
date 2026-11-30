BEGIN;
CREATE TABLE IF NOT EXISTS cutover_auth.telegram_admin_test_send (
 minute_bucket bigint PRIMARY KEY,
 actor uuid NOT NULL,
 chat_id text NOT NULL CHECK(chat_id ~ '^-[1-9][0-9]{0,14}$'),
 requested_at timestamptz NOT NULL DEFAULT now(),
 state text NOT NULL DEFAULT 'claimed' CHECK(state IN ('claimed','sent','failed')),
 finished_at timestamptz
);
COMMIT;
