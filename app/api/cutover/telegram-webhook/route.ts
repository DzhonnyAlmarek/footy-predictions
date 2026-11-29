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
    const match = new RegExp("^/start ([a-f0-9]{48})$").exec(message.text.trim());
    if (!match) return ok();
    const hash = createHash("sha256").update(match[1]).digest("hex");
    const sql = neon(process.env.CUTOVER_AUTH_DATABASE_URL!);
    // Consume token atomically so concurrent webhooks cannot link it twice.
    const consumed = await sql`
      UPDATE cutover_auth.telegram_link_tokens SET used_at=now()
      WHERE token_hash=decode(${hash},'hex') AND used_at IS NULL AND expires_at>now()
      RETURNING user_id::text AS user_id`;
    const userId = consumed[0]?.user_id;
    if (!userId) return ok();
    // Chat ownership is explicit consent established by Telegram /start.
    await sql`INSERT INTO cutover_auth.telegram_preferences(user_id,chat_id,enabled,linked_at,updated_at)
      VALUES (${userId}::uuid,${chat.id}::bigint,true,now(),now())
      ON CONFLICT(user_id) DO UPDATE SET chat_id=EXCLUDED.chat_id,enabled=true,linked_at=now(),updated_at=now()`;
    const botToken = process.env.CUTOVER_TELEGRAM_BOT_TOKEN;
    if (botToken) {
      await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({chat_id:chat.id,text:"Клуб им. А.Н. Мурашева: напоминания о несохранённых прогнозах подключены."}),
        signal:AbortSignal.timeout(7000)
      }).catch(() => undefined);
    }
    return ok();
  } catch {
    // Telegram will retry unsuccessful deliveries.
    return NextResponse.json({ ok:false }, {status:503,headers:{"Cache-Control":"no-store"}});
  }
}
