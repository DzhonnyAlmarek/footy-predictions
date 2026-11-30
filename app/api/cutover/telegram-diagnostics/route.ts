import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

// Read-only diagnostic on the isolated private preview container.
// Never add this route to an API Gateway or a production target.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function matchesBearer(header: string | null, expected: string | undefined): boolean {
  if (!header || !header.startsWith("Bearer ") || !expected || expected.length < 32) return false;
  const supplied = Buffer.from(header.slice(7));
  const reference = Buffer.from(expected);
  return supplied.length === reference.length && timingSafeEqual(supplied, reference);
}

export async function GET(req: NextRequest) {
  const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
  if (
    process.env.DEPLOY_TARGET !== "yandex-neon-cutover-preview" ||
    process.env.ENABLE_CUTOVER_PREVIEW !== "true" ||
    process.env.ENABLE_CUTOVER_TELEGRAM !== "true"
  ) {
    return NextResponse.json({ error: "not_found" }, { status: 404, headers });
  }
  if (!matchesBearer(req.headers.get("authorization"), process.env.CUTOVER_REMINDER_CRON_SECRET)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers });
  }
  const token = process.env.CUTOVER_TELEGRAM_BOT_TOKEN;
  if (!token) {
    return NextResponse.json({ tokenPresent: false, telegramReachable: false, error: "bot_token_missing" }, { headers });
  }
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
      method: "GET",
      cache: "no-store",
      signal: AbortSignal.timeout(7000),
    });
    // Do not expose Telegram response bodies, bot token or chat identifiers.
    const result = {
      tokenPresent: true,
      telegramReachable: true,
      httpStatus: response.status,
      botAuthorized: response.ok,
    };
    return NextResponse.json(result, { headers });
  } catch (error) {
    return NextResponse.json({
      tokenPresent: true,
      telegramReachable: false,
      error: "telegram_transport_failure",
      errorType: error instanceof Error ? error.name : "unknown",
    }, { headers });
  }
}
