import { sendTelegramViaAlternateIp, useTelegramAlternateIp } from "@/lib/cutover-telegram-transport";
import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";
import { cutoverAuthEnabled } from "@/lib/cutover-participant-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const ok = () => NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
function secretMatches(actual: string | null, expected: string | undefined) {
  if (!actual || !expected || expected.length < 32) return false;
  const a = Buffer.from(actual), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a,b);
}
async function sendConfirmation(botToken: string, chatId: number, message: string): Promise<void> {
  try {
    const path = `/bot${botToken}/sendMessage`;
    const body = JSON.stringify({ chat_id: chatId, text: message });
    if (useTelegramAlternateIp()) {
      await sendTelegramViaAlternateIp(path, body);
      return;
    }
    const response = await fetch(`https://api.telegram.org${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal: AbortSignal.timeout(7000),
    });
    if (!response.ok) {
      // Do not log response bodies: Telegram may include private chat metadata.
      console.error("cutover_telegram_confirmation_failed", { httpStatus: response.status });
    }
  } catch (error) {
    // No bot token, chat identifier, request body or link token in diagnostics.
    console.error("cutover_telegram_confirmation_transport_error", {
      errorType: error instanceof Error ? error.name : "unknown",
    });
  }
}
export async function POST(req: NextRequest) {
  if (!cutoverAuthEnabled() || process.env.ENABLE_CUTOVER_TELEGRAM !== "true") return new Response(null, { status: 404 });
  if (!secretMatches(req.headers.get("x-telegram-bot-api-secret-token"), process.env.CUTOVER_TELEGRAM_WEBHOOK_SECRET))
    return new Response(null, { status: 403 });
  if (Number(req.headers.get("content-length") || 0) > 8192) return new Response(null, { status: 413 });
  try {
    const update = await req.json();
    const message = update?.message;
    const chat = message?.chat;
    // Private chat only: do not bind groups, channels, or forwarded messages.
    if (chat?.type !== "private" || !Number.isSafeInteger(chat.id) || typeof message?.text !== "string") return ok();
    const command = message.text.trim();
    if (command === "/stop") {
      const sql = neon(process.env.CUTOVER_AUTH_DATABASE_URL!);
      await sql`UPDATE cutover_auth.telegram_preferences SET enabled=false,updated_at=now()
        WHERE chat_id=${chat.id}::bigint`;
      const botToken = process.env.CUTOVER_TELEGRAM_BOT_TOKEN;
      if (botToken) await sendConfirmation(botToken, chat.id, "Напоминания Клуба им. А.Н. Мурашева отключены. Для повторного подключения открой кабинет участника.");
      return ok();
    }
    const match = new RegExp("^/start ([a-f0-9]{48})$").exec(command);
    if (!match) return ok();
    const hash = createHash("sha256").update(match[1]).digest("hex");
    const sql = neon(process.env.CUTOVER_AUTH_DATABASE_URL!);
    // Bind the chat and consume the one-time token in the SAME statement.
    // Previously a failed preference write could permanently burn a valid link.
    // A Telegram chat cannot be claimed by two different participants.
    const linked = await sql`
      WITH candidate AS (
        SELECT token_hash, user_id
        FROM cutover_auth.telegram_link_tokens
        WHERE token_hash=decode(${hash},'hex') AND used_at IS NULL AND expires_at>now()
        FOR UPDATE
      ), preference AS (
        INSERT INTO cutover_auth.telegram_preferences(user_id,chat_id,enabled,linked_at,updated_at)
        SELECT c.user_id,${chat.id}::bigint,true,now(),now()
        FROM candidate c
        WHERE NOT EXISTS (
          SELECT 1 FROM cutover_auth.telegram_preferences existing
          WHERE existing.chat_id=${chat.id}::bigint AND existing.user_id<>c.user_id
        )
        ON CONFLICT(user_id) DO UPDATE
          SET chat_id=EXCLUDED.chat_id,enabled=true,linked_at=now(),updated_at=now()
        WHERE NOT EXISTS (
          SELECT 1 FROM cutover_auth.telegram_preferences existing
          WHERE existing.chat_id=EXCLUDED.chat_id AND existing.user_id<>EXCLUDED.user_id
        )
        RETURNING user_id
      )
      UPDATE cutover_auth.telegram_link_tokens link
      SET used_at=now()
      FROM preference pref
      WHERE link.token_hash=decode(${hash},'hex') AND link.user_id=pref.user_id
      RETURNING link.user_id::text AS user_id`;
    if (!linked[0]?.user_id) return ok();
    const botToken = process.env.CUTOVER_TELEGRAM_BOT_TOKEN;
    if (botToken) {
      await sendConfirmation(botToken, chat.id, "Клуб им. А.Н. Мурашева: напоминания о несохранённых прогнозах подключены.");
    }
    return ok();
  } catch {
    // Telegram will retry unsuccessful deliveries.
    return NextResponse.json({ ok:false }, {status:503,headers:{"Cache-Control":"no-store"}});
  }
}
