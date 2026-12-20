"use strict";

const TIMER_EVENT = "yandex.cloud.events.serverless.triggers.TimerMessage";

exports.handler = async (event, context) => {
  const { CUTOVER_REMINDER_CONTAINER_ID: containerId, CUTOVER_REMINDER_CRON_SECRET: secret,
    CUTOVER_REMINDER_TIMER_ID: timerId } = process.env;
  const iamToken = context?.token?.access_token;
  if (!/^bba[a-z0-9]{17}$/.test(containerId ?? "") ||
      containerId === "bba2vqkcdobbhl18ue29" || !timerId ||
      !secret || secret.length < 32 || !iamToken) {
    throw new Error("reminder_timer_not_configured");
  }

  const messages = event?.messages;
  if (!Array.isArray(messages) || messages.length !== 1 ||
      messages[0]?.event_metadata?.event_type !== TIMER_EVENT ||
      messages[0]?.details?.trigger_id !== timerId) {
    throw new Error("unexpected_reminder_timer_event");
  }

  const url = `https://${containerId}.containers.yandexcloud.net/api/cutover/telegram-reminders`;
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${iamToken}`,
        "x-cutover-reminder-secret": secret,
      },
      redirect: "error",
      signal: AbortSignal.timeout(65000),
    });
  } catch {
    throw new Error("reminder_container_unreachable");
  }
  if (!response.ok) throw new Error(`reminder_container_http_${response.status}`);
  const result = await response.json().catch(() => null);
  if (result?.ok !== true) throw new Error("invalid_reminder_container_response");
  return { ok: true, claimed: result.claimed, sent: result.sent, failed: result.failed,
    cancelled: result.cancelled };
};
