import { randomBytes, createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";
import { authenticatedCutoverParticipant, cutoverAuthEnabled, CUTOVER_COOKIE, CUTOVER_HEADERS } from "@/lib/cutover-participant-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers: CUTOVER_HEADERS });
const enabled = () => cutoverAuthEnabled() && process.env.ENABLE_CUTOVER_TELEGRAM === "true";
async function identity(req: NextRequest) {
  return authenticatedCutoverParticipant(req.cookies.get(CUTOVER_COOKIE)?.value);
}
export async function GET(req: NextRequest) {
  if (!enabled()) return reply({ enabled: false }, 404);
  try {
    const userId = await identity(req);
    if (!userId) return reply({ error: "unauthorized" }, 401);
    const sql = neon(process.env.CUTOVER_AUTH_DATABASE_URL!);
    const rows = await sql`SELECT enabled,chat_id IS NOT NULL AS linked
      FROM cutover_auth.telegram_preferences WHERE user_id=${userId}::uuid LIMIT 1`;
    return reply({ enabled: true, linked: rows[0]?.linked === true, subscribed: rows[0]?.enabled === true });
  } catch { return reply({ error: "unavailable" }, 503); }
}
export async function POST(req: NextRequest) {
  if (!enabled()) return reply({ error: "disabled" }, 404);
  const origin = process.env.CUTOVER_AUTH_ORIGIN;
  if (!origin || req.headers.get("origin") !== origin) return reply({ error: "forbidden" }, 403);
  if (Number(req.headers.get("content-length") || 0) > 1024) return reply({ error: "too_large" }, 413);
  try {
    const userId = await identity(req);
    if (!userId) return reply({ error: "unauthorized" }, 401);
    const body = await req.json().catch(() => null);
    const action = body?.action;
    const sql = neon(process.env.CUTOVER_AUTH_DATABASE_URL!);
    if (action === "disable") {
      await sql`INSERT INTO cutover_auth.telegram_preferences(user_id,enabled)
        VALUES (${userId}::uuid,false) ON CONFLICT(user_id) DO UPDATE SET enabled=false,updated_at=now()`;
      return reply({ ok: true, subscribed: false });
    }
    if (action !== "link") return reply({ error: "invalid_action" }, 400);
    const bot = process.env.CUTOVER_TELEGRAM_BOT_USERNAME;
    if (!bot || !/^[a-zA-Z0-9_]{5,32}$/.test(bot)) return reply({ error: "bot_unconfigured" }, 503);
    const rawToken = randomBytes(24).toString("hex");
    const hash = createHash("sha256").update(rawToken).digest("hex");
    // All older unused links are invalidated; no chat ID is accepted from a browser.
    await sql`DELETE FROM cutover_auth.telegram_link_tokens WHERE user_id=${userId}::uuid`;
    await sql`INSERT INTO cutover_auth.telegram_link_tokens(token_hash,user_id,expires_at)
      VALUES (decode(${hash},'hex'),${userId}::uuid,now()+interval '10 minutes')`;
    return reply({ ok: true, link: `https://t.me/${bot}?start=${rawToken}`, expires_minutes: 10 });
  } catch { return reply({ error: "unavailable" }, 503); }
}
