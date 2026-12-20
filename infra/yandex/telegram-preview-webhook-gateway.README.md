# Telegram preview: narrow webhook gateway (draft, NOT deployed)

**Status:** configuration prepared, not deployed. No webhook registered; Telegram remains off. No database or production changes.

## Architecture

Telegram HTTPS POST → public Yandex API Gateway (one path only) → IAM-authorized invocation of private `footy-cutover-preview` → `POST /api/cutover/telegram-webhook` in the existing application.

Official integration specification: https://yandex.cloud/ru/docs/api-gateway/concepts/extensions/containers

## Security boundaries

1. Gateway publishes exactly **POST /api/cutover/telegram-webhook**. Never add catch-all `/{proxy+}` or GET to this gateway; no login, predictions, admin or read-only diagnostics can be routed through it.
2. Use a *dedicated* invoker service account with `serverless-containers.containerInvoker` permission restricted to container `bba2vqkcdobbhl18ue29`. Do **not** reuse deployer, production runtime or broad folder admin credentials.
3. Application validates the `X-Telegram-Bot-Api-Secret-Token` header using constant-time equality before processing updates, and requires `ENABLE_CUTOVER_TELEGRAM=true`. These checks already exist in the source.
4. **BLOCKER:** current preview revision is not confirmed to have a securely stored `CUTOVER_TELEGRAM_WEBHOOK_SECRET` (>=32 chars). The existing Telegram Lockbox binding for `CUTOVER_TELEGRAM_BOT_TOKEN` is *not* this webhook secret. Additionally, `CUTOVER_REMINDER_CRON_SECRET` (>=32 chars) is separate and needed later for scheduling. Never print, hardcode or commit either secret.
5. The gateway may forward arbitrary public requests to this route; app secret check is mandatory. Gateway does **not** prove that an incoming request originated at Telegram. Deny missing/incorrect secret; avoid logging bodies and sensitive headers.
6. Telegram webhooks require a public HTTPS URL and `setWebhook` with exactly the same secret token. Do **not** call `setWebhook` or switch on Telegram for this draft. Ensure test bot is separate from any existing production bot: a Telegram bot can have only one configured webhook.
7. App's existing handler sends outbound welcome/stop confirmation messages and writes linking/subscription records when enabled; therefore public exposure + enablement is a *separate change requiring explicit approval*.
8. Do not copy real users' Telegram IDs into test, do not insert synthetic matches or alter stage/calendar/points just to trigger reminders.
9. Keep `ENABLE_CUTOVER_PREDICTION_WRITES=false`, `ENABLE_CUTOVER_ADMIN_WRITES=false`, `ENABLE_CUTOVER_RESULT_WRITES=false`. Changes to these gates are out of scope.
10. Gateway integration assumes request path and `X-Telegram-Bot-Api-Secret-Token` are forwarded unchanged; verify this with a negative-path HTTP test before registering Telegram webhook.

## Verified prerequisites and permissions (29 November 2026)

- Read-only GitHub Actions inventory run `46304341159` succeeded overall, but the GitHub OIDC service account received **HTTP 403** listing API Gateways. Therefore gateway existence is **unknown**; do not treat it as empty.
- The same workflow saw exactly one service account in the test folder (`footy-runtime-test`), and the active preview revision has a Telegram **bot token** binding but lacks distinct **webhook secret** and **scheduler secret** bindings. Telegram flag remains false.
- Official Yandex API Gateway integration: `x-yc-apigateway-integration` with `type: serverless_containers`, exact `container_id`, and dedicated `service_account_id`. The latter needs `serverless-containers.containerInvoker` on the isolated container. Avoid assigning folder-wide roles when resource scope is supported.
- To **list gateways only**, `api-gateway.viewer` suffices. Do not assign `api-gateway.editor` to the GitHub deployer merely to inspect the inventory.
- Read-only inventory using an already configured human Yandex CLI account: `yc serverless api-gateway list --folder-id b1gtdrn5t149v0ckl6ql`. This does not deploy or edit a gateway. If denied, request only appropriate viewer permission.
- The OpenAPI specification still contains a placeholder for a *new dedicated* gateway invoker and is intentionally not deployable as-is. No gateway creation was authorized by this status check.

## Existing Production gateway: verified from Yandex CLI (29 Nov 2026)

- Gateway `murashevclub-gateway` (`d5ds64tqghcl7102o435`) is **ACTIVE** and attached to `www.murashevclub.ru`.
- Its OpenAPI catch-all route `/{proxy+}` with `x-yc-apigateway-any-method` forwards to **production** container `bbaquq5i6l35i5kbiufb`, using service account `ajefphrico3hogta85jt`.
- **DO NOT MODIFY, REDEPLOY OR REUSE THIS PRODUCTION GATEWAY.** Its attached domain, routing and service account are strictly out of scope.
- A separate isolated preview gateway is required, with exactly one POST webhook route to preview container `bba2vqkcdobbhl18ue29`. Use a new dedicated invoker service account with minimal container-scoped access. Requires explicit approval prior to creating any public endpoint or modifying IAM.
- Source: `yc serverless api-gateway get` and `get-spec` outputs supplied by the site owner. The GitHub CI read-only identity's earlier gateway-list 403 was a permission boundary, not evidence of absent gateways.

## Gateway created (owner-confirmed 29 Nov 2026)

- Dedicated invoker service account: `footy-telegram-preview-invoker` (`ajejs8sojj8p0peh1r7c`).
- Owner verified `serverless-containers.containerInvoker` binding on the **preview container only** (`bba2vqkcdobbhl18ue29`).
- Separate API Gateway: `footy-telegram-preview-gateway` (`d5dms1vsf0fgn291t98q`).
- Public URL: `https://d5dms1vsf0fgn291t98q.g4vq2kuy.apigw.yandexcloud.net/api/cutover/telegram-webhook`.
- Owner's PowerShell provisioning script reported `SUCCESS` after reading back gateway configuration, with exact single POST route and preview container/service account; **live negative-path HTTP tests still pending**.
- Existing production gateway `d5ds64tqghcl7102o435` and `www.murashevclub.ru` were not targeted.
- Telegram is still disabled; webhook is **not** registered. The app currently lacks webhook and scheduler secret bindings in the active preview revision. **Do not call Telegram `setWebhook` yet.**
- The checked-in YAML remains an example with placeholder; updating the existing provisioned gateway from it would be unsafe. Always verify current gateway spec before any subsequent update.

## Lockbox test-only secrets created (owner-confirmed 30 Nov 2026)

- `footy-telegram-preview-webhook-secret`: `e6qck82pj85ongg2qmq2`; expected entry key `CUTOVER_TELEGRAM_WEBHOOK_SECRET`.
- `footy-telegram-preview-cron-secret`: `e6qv9i4dgr8kausqset3`; expected entry key `CUTOVER_REMINDER_CRON_SECRET`.
- Owner's PowerShell script reported both `CREATED` and `DONE`. No payloads were shared.
- **Not yet confirmed:** active version IDs and entry-key metadata, scoped `lockbox.payloadViewer` grants to the preview runtime account `ajekinma5dcn8agcht7a`, revision secret bindings, and successful live test.
- Do NOT redeploy the preview until verifying pinned versions and preserving every existing environment setting and six Neon/auth Lockbox bindings. Continue with `ENABLE_CUTOVER_TELEGRAM=false`; do not register Telegram webhook or scheduler.

## Active Telegram preview Lockbox versions (owner-confirmed 30 Nov 2026)

- Webhook secret `e6qck82pj85ongg2qmq2`, ACTIVE version `e6q3jr21qne1d2umkc5m`, key `CUTOVER_TELEGRAM_WEBHOOK_SECRET`.
- Reminder cron secret `e6qv9i4dgr8kausqset3`, ACTIVE version `e6qhdqnl1lvbiidqrk05`, key `CUTOVER_REMINDER_CRON_SECRET`.
- Both statuses/keys were verified via `yc lockbox secret list-versions` without reading payload values.
- Next: read access bindings on **each** secret and check that test runtime SA `ajekinma5dcn8agcht7a` has `lockbox.payloadViewer` individually. Do not assign folder-wide rights.
- Preserve existing Neon/auth references, runtime flags, and Telegram disabled state during any future isolated revision deployment.

## Pre-deployment checklist (read-only until authorized)

- Confirm live preview container ID and revision, existing IAM permissions and gateway availability in folder `b1gtdrn5t149v0ckl6ql`.
- Verify webhook secret reference and metadata in a test-only Lockbox, without reading or printing the secret values.
- Prepare dedicated gateway service account with container-scoped invoker role; this changes IAM and requires explicit approval.
- Replace `REPLACE_WITH_DEDICATED_PREVIEW_GATEWAY_INVOKER_ID` in a reviewed copy, not in this template.
- Obtain explicit approval **before** creating any public API Gateway, changing a container revision, registering a bot webhook, turning on Telegram, or sending a real message.
- After approval, first exercise invalid/missing secret (403), wrong method/unlisted paths (404/405) and closed-container status; then coordinate a controlled linking test.
- For rollback, deregister test webhook, disable Telegram flag and remove gateway/invoker after verifying no other dependent resources.

## Current independent functional constraints

- Test branch's current published stage has no future scheduled matches (as checked 29 Nov 2026).
- No Telegram subscriptions or queued reminders exist yet.
- Webhook receiving and the periodic reminder scheduler are *separate* operations. A webhook gateway alone does not schedule reminders or prove outbound delivery.

## Scope of this change

GitHub files only; **no cloud deploy**, no DNS, no secrets, no webhook, no cron, no SQL writes, no Production change.
