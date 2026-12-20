# Telegram — подготовка подключения без изменения Production
Дата: 29.11.2026. Только для PR #65. Этот документ не подтверждает включение рассылки.

## Текущее состояние
- Реализация Telegram маршрутов /api/cutover/telegram, /api/cutover/telegram-webhook и /api/cutover/telegram-reminders подготовлена.
- В middleware добавлены адресные разрешения только для yandex-neon-production-candidate с соответствующими флагами; внутри маршрутов повторно проверяются сессия или секрет.
- Предусмотрены /start <одноразовый код> и /stop, подтверждение согласия через личный чат.
- Пользователь указал публичный username бота **@MurashevClubBot**; существование и владение ботом ещё не подтверждены через Telegram Bot API. Планировщик и конфигурация Yandex Cloud **не созданы и не включены**.
- Работа с реальными уведомлениями невозможна без токена бота и доступа к конфигурации Lockbox/контейнера.

## Действия владельца Telegram
1. В Telegram открыть официальный @BotFather.
2. Убедиться, что **@MurashevClubBot** действительно создан и принадлежит владельцу клуба. Если ещё не создан, создать командой /newbot; имя отображения: «Клуб им. А.Н. Мурашева — напоминания».
3. Сохранить выданный API token **не в переписку и не в GitHub**, а непосредственно в Yandex Lockbox.
4. Публичный username уже указан: **MurashevClubBot**. Внутренние идентификаторы участников передавать в чат не нужно.

## Конфигурация (только после проверки изолированной среды)
- Runtime feature flag: ENABLE_CUTOVER_TELEGRAM=false (до полного теста).
- Runtime variable: CUTOVER_TELEGRAM_BOT_USERNAME=MurashevClubBot.
- Runtime secrets via Yandex Lockbox:
  - CUTOVER_TELEGRAM_BOT_TOKEN (секрет BotFather)
  - CUTOVER_TELEGRAM_WEBHOOK_SECRET (случайная строка 32–64 символа: латинские буквы, цифры, _ или -)
  - CUTOVER_REMINDER_CRON_SECRET (другая независимая случайная строка от 32 символов)
- CUTOVER_AUTH_ORIGIN должен точно совпадать с фактическим HTTPS-доменом нового сайта.
- Telegram setWebhook URL = https://<actual-https-origin>/api/cutover/telegram-webhook.
- В setWebhook передать secret_token равный CUTOVER_TELEGRAM_WEBHOOK_SECRET. Указывать allowed_updates=["message"].
- Планировщик: POST https://<actual-https-origin>/api/cutover/telegram-reminders каждые 5 минут; Authorization: Bearer <CUTOVER_REMINDER_CRON_SECRET>.
- Проверь стоимость/квоты Yandex Cloud перед запуском. Не встраивать секреты в URL, логи, Docker image или репозиторий.

## Приёмка без настоящих участников
1. Изолированная база и отдельный контейнер (не действующая рабочая Neon branch и не Production).
2. С флагом false оба Telegram API закрыты; маршруты предсказуемо не активируются.
3. Тестовый пользователь: открыть «Мои прогнозы» → подключить бота → /start → проверить подписку.
4. Подписанный пользователь с отсутствующим прогнозом в тестовом матче получает уведомление в нужном окне.
5. Если прогноз уже сохранён — уведомления нет; если пользователь выполнил /stop — уведомления нет.
6. Повторный запуск cron не создаёт второе задание; проверка и журнал доставки подтверждены.
7. Проверка мобильного интерфейса и входа участника, отсутствие влияния на начисления.
8. Только после этого отдельно согласовать рабочую SQL-миграцию, развертывание образа и включение флага.

## Аварийное отключение
- Выключить ENABLE_CUTOVER_TELEGRAM и остановить облачный планировщик.
- Отозвать секреты бота в BotFather при утечке токена, перевыпустить Lockbox binding.
- Оставить новые таблицы и журнал для аудита; не удалять прогнозы или points_ledger.

## Обязательный контроль перед setWebhook
- После помещения токена в Lockbox оператор вызывает Telegram Bot API `getMe` из защищённой среды, **не выводя токен в логи**.
- Ответ `ok=true`, `result.is_bot=true`, `result.username=MurashevClubBot` (без учёта регистра) обязателен. При несовпадении отменить настройку: публичное имя само по себе не подтверждает, что токен относится к нужному боту.
- Проверить, что `getWebhookInfo` не показывает чужую конфигурацию, прежде чем заменять существующий webhook. Не менять существующий webhook без проверки назначения.


## Lockbox: идентификатор и ограничение автоматической проверки
- Пользователь сообщил о создании секрета `murashevclub-telegram`, ID **`e6qrkhditdi0hrhil6um`**. Само значение Telegram API token не записано ни в GitHub, ни в этот документ.
- Подготовлен GitHub workflow только для чтения метаданных по точному ID и имени; попытка встроить его в стандартный CI 29.11.2026 не запустилась: задание `lockbox-metadata` завершилось `failure` без шагов и доступных логов, поэтому **проверка доступа сервисного аккаунта и наличия секрета не подтверждена**.
- Чтобы не блокировать проверки сборки, диагностическое задание исключено из стандартного CI. Отдельный workflow оставлен как подготовленный сценарий, не как свидетельство успешной проверки.
- После получения прав на read-only metadata необходимо отдельно проверить folder, secret ID, active version и разрешения привязки секрета к служебной учётной записи контейнера. До этого новую ревизию сайта и Telegram webhook не включать.


## Подтверждённая конфигурация по снимкам пользователя — 29.11.2026
- Секрет `murashevclub-telegram` активен, ID `e6qrkhditdi0hrhil6um`, текущая версия `e6q0sn7lvit5offi0l1g`, ключ `CUTOVER_TELEGRAM_BOT_TOKEN` со скрытым заполненным значением.
- В правах секрета сервисному аккаунту `footy-runtime-test` (`ajekinma5dcn8agcht7a`) назначена `lockbox.payloadViewer` на уровне секрета. Это подтверждает настройку разрешения в UI, но не чтение payload во время выполнения.
- На экране редактора `footy-cutover-preview` показана подготовленная привязка ключа `CUTOVER_TELEGRAM_BOT_TOKEN` к этому секрету/версии, `ENABLE_CUTOVER_TELEGRAM=false` и HTTPS-origin `https://bba2vqkcdobbhll8ue29.containers.yandexcloud.net`. Снимок **не доказывает, что ревизия создана**; значения могли остаться несохранёнными.
- Значения `DEPLOY_TARGET` и `CUTOVER_TELEGRAM_BOT_USERNAME` в снимке не видны. **Не считать их выставленными.** Для тестового контейнера нужны `DEPLOY_TARGET=yandex-neon-cutover-preview` и `CUTOVER_TELEGRAM_BOT_USERNAME=MurashevClubBot`.
- Код PR №65 уже поддерживает ограниченный доступ Telegram API в `yandex-neon-cutover-preview`, но рабочий образ контейнера может быть старее: **изменение в GitHub не означает развёртывания**.
- Перед выпуском надо независимо подтвердить, что preview использует изолированную БД, а не рабочую ветку Neon. Если источник совпадает, **не выполнять миграцию и не включать Telegram**, иначе тестовые подключения будут записываться в рабочую БД.
- Изоляция `footy-cutover-preview` от домена `www.murashevclub.ru` также требует подтверждения. Не создавать новую ревизию/триггеры без безопасного плана.


## Read-only comparison: Neon preview versus working branch (29.11.2026)
- `CUTOVER_PREVIEW_ALLOWED_HOST=ep-icy-union-b1h1p4zn.c-5.eu-central-1.aws.neon.tech` verified by Neon endpoint search as **branch `br-late-grass-b14rxtc7`**, project `billowing-violet-17395870`. Working candidate branch: `br-solitary-unit-b17pkf8k`, hostname `ep-divine-rain-b1d1r892.c-5.eu-central-1.aws.neon.tech`.
- Preview: **1524** predictions, **10** participant session records, current published stage **14** with 56 matches, 4 flagged test matches. Working: **1806** predictions, **210** session records, current published stage **15** with 56 matches, 0 flagged test matches. Counts are read-only snapshots, not a transfer plan.
- Both branches have `cutover_auth.participant_credentials` and `participant_sessions`, but **neither** contains Telegram tables (`telegram_preferences`, `telegram_link_tokens`, `telegram_reminder_outbox`).
- Preview `cutover_auth.participant_credentials` **does not have** column `must_change_password`. Working branch has `boolean NOT NULL DEFAULT false`. Current application checks this column in `authenticatedCutoverParticipant`: with old preview schema it can fail on participant authentication.
- Code in feature branch now **pins** `DEPLOY_TARGET=yandex-neon-cutover-preview` to the verified preview hostname and fails closed on a different `CUTOVER_AUTH_ALLOWED_HOST`. This does not verify that `CUTOVER_AUTH_DATABASE_URL` actually uses that hostname until a deployed runtime is inspected.
- **No DB changes made.** Do not run `cutover-telegram-reminders.sql` on working branch or preview until impact and rollback are approved. Do not copy passwords, sessions, predictions or points into this branch from working.
- Before a preview deployment: verify the rendered `CUTOVER_AUTH_ALLOWED_HOST` Lockbox key matches the preview host; verify the image being deployed contains this feature branch; confirm the preview container is not serving the public club domain; decide how to add the missing `must_change_password` column to the preview with a protected snapshot and rollback plan.
- After those prerequisites, test the additive Telegram schema migration, webhook and cron on preview only, with `ENABLE_CUTOVER_TELEGRAM=false` until the explicitly authorized live-send test.
