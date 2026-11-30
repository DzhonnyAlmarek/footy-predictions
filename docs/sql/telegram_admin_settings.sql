BEGIN;
CREATE TABLE IF NOT EXISTS cutover_auth.telegram_admin_settings (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 enabled boolean NOT NULL DEFAULT false,
 group_enabled boolean NOT NULL DEFAULT true,
 personal_enabled boolean NOT NULL DEFAULT false,
 group_chat_id text NOT NULL DEFAULT '-5011165096' CHECK (group_chat_id ~ '^-[1-9][0-9]{0,14}$'),
 reminder_minutes integer[] NOT NULL DEFAULT ARRAY[1440,180,30] CHECK (cardinality(reminder_minutes) BETWEEN 1 AND 10 AND array_position(reminder_minutes,NULL) IS NULL AND 5 <= ALL(reminder_minutes) AND 10080 >= ALL(reminder_minutes)),
 only_missing boolean NOT NULL DEFAULT true,
 template text NOT NULL DEFAULT '⚽ Напоминание клуба. Матч «{матч}». Дедлайн: {дедлайн} МСК. Проверь свой прогноз: {сайт}' CHECK (length(template) BETWEEN 1 AND 1000),
 revision bigint NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid
);
INSERT INTO cutover_auth.telegram_admin_settings(singleton) VALUES(true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS cutover_auth.telegram_admin_settings_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 changed_at timestamptz NOT NULL DEFAULT now(),
 actor uuid NOT NULL,
 before_settings jsonb NOT NULL,
 after_settings jsonb NOT NULL
);
COMMIT;
