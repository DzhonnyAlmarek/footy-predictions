# Preview-only Lockbox secret creation

Two independent random 256-bit hex values are generated on the operator's machine and passed to `yc lockbox secret create --payload -` through standard input. No payloads should be pasted into terminals, commit history, screenshots, logs or chat.

Confirmed infrastructure before this step: API Gateway `d5dms1vsf0fgn291t98q`, private preview container `bba2vqkcdobbhl18ue29`, dedicated invoker `ajejs8sojj8p0peh1r7c`; Production gateway `d5ds64tqghcl7102o435` must not be modified.

Expected secret resource names:
- `footy-telegram-preview-webhook-secret`, entry `CUTOVER_TELEGRAM_WEBHOOK_SECRET`;
- `footy-telegram-preview-cron-secret`, entry `CUTOVER_REMINDER_CRON_SECRET`.

For safety:
- inspect existing secrets and reuse unchanged if names match; do not rotate on rerun.
- bind secret *references* to an isolated preview revision separately, preserving all existing revision properties and existing six auth/DB Lockbox bindings. Never overwrite with a minimal `yc container revision deploy` invocation.
- Lockbox creation does **not** make either secret available to the container; `lockbox.payloadViewer` on these two resources must later be granted to the **preview runtime** account `ajekinma5dcn8agcht7a`, not the invoker.
- Keep Telegram disabled and webhook unregistered until test-only binding and auth protections are verified.
