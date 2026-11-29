# Yandex Cloud: подготовка отдельной тестовой ревизии Telegram

Дата: 29.11.2026. **Документ для проверки и ручного согласования; не является опубликованной ревизией.**

## Точная граница
- Целевой контейнер: `footy-cutover-preview`. Точный ID контейнера и активную ревизию следует прочитать в Yandex Cloud непосредственно перед развёртыванием, не полагаться на ID другого контейнера.
- **Не использовать** файл `deploy/yandex/footy-cutover-candidate.yaml`: он описывает **другой** контейнер (`footy-cutover-candidate`) и старый образ.
- Исходный код Telegram: ветка `feature/prediction-control-telegram-20261129`, PR #65. Не подменять код произвольным tag или старой сборкой.
- Тестовый endpoint Neon: `ep-icy-union-b1h1p4zn.c-5.eu-central-1.aws.neon.tech`, ветка `br-late-grass-b14rxtc7`. Отдельная резервная ветка `br-small-math-b1ogz9in` создана и в статусе ready.
- Рабочий Neon endpoint: `ep-divine-rain-b1d1r892.c-5.eu-central-1.aws.neon.tech`, ветка `br-solitary-unit-b17pkf8k`. **Не трогать.**
- Две аддитивные миграции preview выполнены 29.11.2026 и проверены. Не повторять их без необходимости, не переносить прогнозы/баллы.

## Безопасная ревизия: требования к текущему редактору
- В Yandex Cloud перед выпуском установить точный ID целевого контейнера, активную ревизию, её image digest, связанный домен, сервисный аккаунт, ресурсы, timeout, network, concurrency и все bindings Lockbox. Сравнить новую конфигурацию со старой; не терять bindings.
- Новый image должен иметь проверяемый **digest** и подтверждённое соответствие конкретному commit PR #65. CI `docker build` без публикации — **не** означает наличие образа в Yandex Registry.
- `DEPLOY_TARGET=yandex-neon-cutover-preview`
- `ENABLE_CUTOVER_PREVIEW=true`
- `ENABLE_CUTOVER_AUTH=true`
- `ENABLE_CUTOVER_TELEGRAM=false` **при первом выпуске**
- `CUTOVER_TELEGRAM_BOT_USERNAME=MurashevClubBot`
- `CUTOVER_AUTH_ALLOWED_HOST=ep-icy-union-b1h1p4zn.c-5.eu-central-1.aws.neon.tech` (в Lockbox, если используется binding): значение должно совпадать **с фактическим hostname** `CUTOVER_AUTH_DATABASE_URL`.
- `CUTOVER_AUTH_ORIGIN` должен совпадать с **реальным HTTPS-origin** именно preview-контейнера, не с `www.murashevclub.ru`.
- Сервисный аккаунт `footy-runtime-test` (`ajekinma5dcn8agcht7a`) имеет по ранее предоставленному экрану роль `lockbox.payloadViewer` на `murashevclub-telegram`. Это ещё не доказательство успешного чтения токена во время выполнения.
- Привязка `CUTOVER_TELEGRAM_BOT_TOKEN` → Lockbox secret `murashevclub-telegram` (ID `e6qrkhditdi0hrhil6um`) / key `CUTOVER_TELEGRAM_BOT_TOKEN`. Сам токен не выводить в логи или GitHub.
- Для дальнейшей работы webhook/cron потребуются **отдельные** `CUTOVER_TELEGRAM_WEBHOOK_SECRET` и `CUTOVER_REMINDER_CRON_SECRET` со своими bindings. Не придумывать или печатать их значения.
- Проверить реальную изоляцию доменов и назначения текущей ревизии перед изменениями. Не переключать маршруты рабочего сайта.

## Что осталось непроверенным (блокирует развёртывание)
1. Yandex Cloud **активная ревизия** контейнера `footy-cutover-preview` и её image digest — нет прямого read-only подключения к Yandex Cloud API из текущей среды; пользовательский снимок редактора не доказывает текущую ревизию.
2. Выпущенный **новый image digest**, который соответствует commit этой ветки, и наличие такого образа в Container Registry.
3. Полные bindings и фактические runtime-переменные active revision: особенно hostname и origin. В редакторе ранее показаны будущие значения, не гарантирована их публикация.
4. Наличие webhook/cron секретов и отсутствие чужого существующего Telegram webhook.
5. Интеграционное тестирование тестового входа, подписки и уведомлений только на добровольном тестовом аккаунте.

## Контроль перед отдельным разрешением выпуска
- GitHub CI: npm, TypeScript, Next.js, SQL/PostgreSQL synthetic, Docker build **без registry push** и fail-closed HTTP smoke.
- Затем read-only получить текущую ревизию Yandex и сравнить с новой; зафиксировать, что новый image существует и настроен только на preview.
- Развёртывание preview — отдельная операция после просмотра конфигурации и явного согласования.
- Первый выпуск только с `ENABLE_CUTOVER_TELEGRAM=false`. `setWebhook`, запуск cron и доставка сообщений — **отдельные этапы** после проверки.
- Rollback: вернуть предыдущую active revision, не удалять таблицы Telegram, не откатывать Neon без отдельного согласия.

## Защита от ложных выводов
Проверка статического кода и локального Docker-контейнера не подтверждает доступ к Yandex Lockbox, актуальность реальной редакции, существование Registry image или работу Telegram API.


## CI Docker preflight result — 29.11.2026
- GitHub Actions run **46289106927** (commit `2d76d1718819599ff67599d969f0cd6da11252bd`) completed **success** in all jobs: `verify`, `sql-isolated`, `container-preview-smoke`.
- Docker image built **locally on CI runner only**; not uploaded to Yandex Container Registry.
- Container started with `DEPLOY_TARGET=yandex-neon-cutover-preview`, `ENABLE_CUTOVER_PREVIEW=true`, `ENABLE_CUTOVER_AUTH=false`, `ENABLE_CUTOVER_TELEGRAM=false`; HTTP test verified Telegram API and webhook both returned **503**. This verifies fail-closed routing, not integration with Neon, Telegram or Lockbox.
- No new Yandex Cloud container revision was created.


## Registry publication attempt — 29.11.2026
- Attempted CI run `46290281925`: `verify`, `sql-isolated`, and `container-preview-smoke` **success**.
- `publish-preview-image` job `141432472412` **failure before any runner steps** (GitHub returns empty steps, log download 404). No evidence that OIDC exchange, Docker login, build or registry push ran. **Image NOT confirmed published**.
- [Likely] `yandex-test` GitHub Environment restrictions prevented job start; the cause remains unverified without an environment configuration inspection. Do not remove environment protection or broaden federated identity to bypass it.
- Job was converted to explicitly approved `workflow_dispatch` with confirmation `PUBLISH-PREVIEW-ONLY`. Standard PR and branch CI no longer auto-publish images.
- For investigation, inspect GitHub → Settings → Environments → `yandex-test` (deployment branches, required reviewers) and the run's failure summary; authorize the narrow feature branch if appropriate under existing security policy.
- **No Yandex Serverless Container revision, webhook or cron was deployed or changed.** The active preview revision continues with its previously selected image.


## Approved next phase: one isolated preview revision (29.11.2026)
- User authorized test deployment with a request **not to repeat lengthy tests**.
- Published and verified image: `registry.yandexcloud.net/crpocq57tud830bhe7ck/footy-cutover-preview@sha256:0cf0a7a09bfc0130f605aa53d96e2e4e0797a419b01a3f654e68ef3a73604f98` from source `d6c80cc4aab3e3cb1af7e92d87a91b1cc7956581`. Publication workflow run `46293174661` succeeded.
- Dedicated manually dispatched workflow: `.github/workflows/deploy-isolated-telegram-preview-revision.yml` placed on `main` (discoverable) and `feature/prediction-control-telegram-20261129` (allowed `yandex-test` environment).
- It deploys exclusively container `bba2vqkcdobbhll8ue29`, preserves prior active revision config, forces Telegram, prediction writes, admin writes, result writes OFF, and requires exact preview Lockbox bindings for auth DB and Neon host. Adds Telegram bot Lockbox binding only if missing. Does NOT configure webhook, cron, public domain, or production container.
- The GitHub workflow file being created does **not** create any Yandex revision; actual deployment requires the user's manual `Run workflow` from the exact feature branch with confirmation `DEPLOY-ONLY-PREVIEW`.
- On missing/mismatched bindings or advanced options, it must abort before calling `revisions:deploy`. On successful API request, it confirms the active revision and reports old revision for rollback. If the operation fails after submission, inspect the Yandex revision; do not infer rollback from workflow failure alone.
- After deployment only two targeted checks: active revision image+Telegram flag and preview user login/session (if externally reachable to authorized tester); no automatic repeat of previous CI or synthetic SQL tests.
