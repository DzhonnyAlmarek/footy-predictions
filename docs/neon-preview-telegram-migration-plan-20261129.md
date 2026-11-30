# План изменений базы: только Neon preview (29.11.2026)

**Статус на 29.11.2026:** две миграции **применены только к Neon preview** `br-late-grass-b14rxtc7` после подтверждённого резервирования и явного согласия пользователя. Независимая сверка данных успешна. **Новая Yandex Cloud ревизия не создана; Telegram выключен.** Подробный протокол выполнения — в разделе Execution report ниже.

## Цель и точная область
- Проект: `billowing-violet-17395870`; ветка: `br-late-grass-b14rxtc7` (`footy-cutover-schema-validation-2026-10-17`); БД: `neondb`.
- Подтверждённый endpoint: `ep-icy-union-b1h1p4zn.c-5.eu-central-1.aws.neon.tech`.
- **Не менять** рабочую ветку `br-solitary-unit-b17pkf8k`, default `br-autumn-union-b1br9jf2`, Supabase, продакшен-контейнер, домен, прогнозы, результаты, `points_ledger`, правила начислений.
- Зафиксировано чтением каталога: preview содержит 1524 прогноза и 10 записей сессий; текущий published stage = 14. Рабочая ветка содержит 1806 прогнозов, 210 сессий, current stage = 15. Это разные исторические снимки; **не синхронизировать их ради Telegram**.

## Состав двух аддитивных изменений
1. `scripts/sql/cutover-preview-auth-compat.sql`: добавляет **только** `cutover_auth.participant_credentials.must_change_password boolean NOT NULL DEFAULT false` с защитой от неподходящего существующего столбца. Действующие пароли, хеши, сессии и роли не переписываются.
2. `scripts/sql/cutover-telegram-reminders.sql`: создаёт **только** `cutover_auth.telegram_preferences`, `cutover_auth.telegram_link_tokens`, `cutover_auth.telegram_reminder_outbox` и их индексы. Таблицы пустые по умолчанию, никто не подписывается автоматически.
3. Оба файла используют транзакции; первый ограничивает ожидание блокировок 5 секундами. Не запускать повторные попытки вслепую при ошибке.

## Контрольные условия, проверенные перед применением в preview
- Убедиться, что ни один другой активный тестовый сервис не использует эту ветку для несовместимых сценариев; снимок `pg_stat_activity` сам по себе не доказывает отсутствие внешних сервисов.
- Проверить свежие сведения о ветке и её endpoint и **полный** `CUTOVER_AUTH_ALLOWED_HOST` из Lockbox; он должен совпадать с `ep-icy-union-b1h1p4zn.c-5.eu-central-1.aws.neon.tech`.
- Создать и проверить откатный снимок **именно preview** (при лимите веток — согласовать альтернативный бэкап). Применение запрещено без способа возврата.
- Сохранить read-only контрольные значения по `predictions`, `points_ledger`, `participant_credentials`, `participant_sessions`, `stages`, `matches` и сверить после.
- Принять отдельно решение об изменении preview; это не рабочая БД, но данные исторические. **Явное согласие владельца на изменение обязательно.**

## Проверка после применения в preview (выполнена; подробности ниже)
- Повторить миграции и убедиться в идемпотентности.
- Контрольные количества прогнозов, начислений, матчей, сессий/учётных записей должны совпасть.
- Проверить, что новый `must_change_password` у старых пользователей имеет `false`; тестовый вход успешен, рабочий сайт не меняется.
- Проверить `ENABLE_CUTOVER_TELEGRAM=false` и отсутствие подписок / доставок. Реальная проверка `/start` и `/stop` только после согласованного тестового релиза и проверки `getMe`.
- Сначала проверить версию Docker-образа: подготовка PR №65 **не означает**, что она запущена на `footy-cutover-preview`.

## Откат и аварийные действия
- До включения флага Telegram остановить любое изменение и сохранить текущую работающую Yandex-ревизию. При сбое миграции транзакция соответствующего SQL откатывается.
- Если проблема выявлена после коммита, выключить Telegram и вернуть предыдущую ревизию приложения. Аддитивные объекты БД **не удалять автоматически**: это лишний риск и удаление журнала согласий.
- Восстановление из заранее проверенного snapshot preview — **отдельная операция с согласованием**. Не сбрасывать ветку и не удалять прогнозы ради отката.
- Не развертывать новый образ на `www.murashevclub.ru` до отдельного решения.

## Что проверено в GitHub Actions
- CI использует одноразовый PostgreSQL 17 с синтетическими профилями, учётными записями, сессиями, матчем и прогнозом.
- Проверены: добавление поля, сохранность пароля/сессии/прогноза, повторный запуск; создание Telegram-схемы, запрет перепривязки чужого Telegram-чата, согласие и отказ, дедупликация уведомлений.
- Это **не** интеграционный тест против настоящей Neon preview и не подтверждение готовности Yandex Cloud.


## Backup checkpoint — 29.11.2026
- С явного согласия владельца удалена **только** архивная ветка `br-cold-mouse-b1hp2dew` (`stage-tour-overlay-validation-2026-10-16`), предварительно проверено: archived, no children, non-default, unprotected.
- Создана новая резервная дочерняя ветка **`br-small-math-b1ogz9in`**, название `backup-preview-before-telegram-20261129`, parent **`br-late-grass-b14rxtc7`**, parent LSN `0/35272D0`. Neon подтвердил состояние **ready**. Создана с `no_compute=true`, чтобы не расходовать ресурсы вычисления.
- Прямой Neon snapshot был недоступен для non-root branch (`HTTP 400`), поэтому вместо него используется точная point-in-time дочерняя ветка.
- Перед миграцией preview read-only контрольные значения: `predictions=1524`, `points_ledger=1516`, `matches=465`, `profiles=7`, `credentials=6`, `sessions=10`, `test_matches=4`.
- `pg_stat_activity` не показал иных активных сессий на момент проверки. **Это не доказывает отсутствия внешних пользователей ветки**: `footy-cutover-preview` уже настроен на этот endpoint, и другие спящие клиенты могут подключиться позже.
- **Миграции не применены**: требуется отдельно подтвердить зависимости реальных тестовых сервисов и отсутствие несовместимой нагрузки. Не использовать backup-ветку для тестов/миграций.


## Execution report — 29.11.2026
**Applied only to preview branch** `br-late-grass-b14rxtc7`, project `billowing-violet-17395870`, database `neondb`. This was explicitly authorized by the owner after confirming dependencies and creating a ready backup branch.

- Old archived `br-cold-mouse-b1hp2dew` was deleted with explicit owner assent, and only after confirming archived/non-default/no child branches.
- Backup `br-small-math-b1ogz9in` (`backup-preview-before-telegram-20261129`) confirmed **ready**, parent `br-late-grass-b14rxtc7`, parent LSN `0/35272D0`, no compute. Preserve for rollback.
- Catalog check before migration: absence of Telegram tables and of `must_change_password`, no custom auth triggers, no other connected sessions visible in `pg_stat_activity`; existing test preview container uses this endpoint. Additive SQL is backward compatible with existing columns/records.
- Both migrations were applied **as one successful Neon SQL transaction**, with `lock_timeout=5s`, `statement_timeout=45s`, pre/post counts and existence guards. The transaction completed successfully.
- Independent read-only post-check: `predictions=1524`, `points_ledger=1516`, `matches=465`, `profiles=7`, `credentials=6`, `sessions=10`, `test_matches=4` (all match baseline).
- `must_change_password boolean NOT NULL DEFAULT false` exists; all 6 existing credential rows have `false`.
- `telegram_preferences=0`, `telegram_link_tokens=0`, `telegram_reminder_outbox=0`; all 3 tables and expected indexes confirmed.
- **No SQL on working** `br-solitary-unit-b17pkf8k` **or default production** `br-autumn-union-b1br9jf2`. No Yandex deployment or Telegram messages.
- Next: verify current preview container runtime/image and secret bindings, prepare isolated candidate revision from PR #65, and only then opt-in test with bot and authorized test account. `ENABLE_CUTOVER_TELEGRAM` remains false.
