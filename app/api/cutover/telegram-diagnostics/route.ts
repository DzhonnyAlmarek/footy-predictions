import { timingSafeEqual } from "node:crypto";
import { lookup, resolve4, resolve6 } from "node:dns/promises";
import https from "node:https";
import { NextRequest, NextResponse } from "next/server";

// Read-only diagnostic on the isolated private preview container.
// Never add this route to an API Gateway or a production target.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

function matchesSecret(header: string | null, expected: string | undefined): boolean {
  if (!header || !expected || expected.length < 32) return false;
  const supplied = Buffer.from(header);
  const reference = Buffer.from(expected);
  return supplied.length === reference.length && timingSafeEqual(supplied, reference);
}

function errorType(error: unknown): string {
  return error instanceof Error ? error.name : "unknown";
}
async function probeDNS() {
  const results = await Promise.allSettled([
    lookup("api.telegram.org", { all: true }),
    resolve4("api.telegram.org"),
    resolve6("api.telegram.org"),
  ]);
  const [lookupAll, a, aaaa] = results;
  return {
    lookup: lookupAll.status === "fulfilled" ? {
      ok: true, ipv4: lookupAll.value.filter((v) => v.family === 4).length,
      ipv6: lookupAll.value.filter((v) => v.family === 6).length,
    } : { ok: false, errorType: errorType(lookupAll.reason) },
    resolve4: a.status === "fulfilled" ? { ok: true, count: a.value.length }
      : { ok: false, errorType: errorType(a.reason) },
    resolve6: aaaa.status === "fulfilled" ? { ok: true, count: aaaa.value.length }
      : { ok: false, errorType: errorType(aaaa.reason) },
  };
}

async function probeDefault(token: string) {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
      cache: "no-store",
      signal: AbortSignal.timeout(7000),
    });
    return { connected: true, httpStatus: response.status, authorized: response.ok };
  } catch (error) {
    return { connected: false, errorType: errorType(error) };
  }
}

async function probeIPv4(token: string) {
  return new Promise<{ connected: boolean; httpStatus?: number; authorized?: boolean; errorType?: string }>((resolve) => {
    const request = https.get({
      protocol: "https:",
      hostname: "api.telegram.org",
      path: `/bot${token}/getMe`,
      family: 4,
      timeout: 7000,
      // Automatic TLS certificate validation remains enabled.
    }, (response) => {
      const status = response.statusCode || 0;
      response.resume();
      resolve({ connected: true, httpStatus: status, authorized: status === 200 });
    });
    request.on("timeout", () => request.destroy(new Error("network_timeout")));
    request.on("error", (error: Error) => {
      resolve({ connected: false, errorType: error.message === "network_timeout" ? "TimeoutError" : errorType(error) });
    });
  });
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
  if (!matchesSecret(req.headers.get("x-cutover-diagnostic-secret"), process.env.CUTOVER_REMINDER_CRON_SECRET)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403, headers });
  }
  const token = process.env.CUTOVER_TELEGRAM_BOT_TOKEN;
  if (!token) return NextResponse.json({ tokenPresent: false, error: "bot_token_missing" }, { headers });
  // No response bodies, destination addresses, credentials or chat IDs are returned.
  const [dns, standard, ipv4] = await Promise.all([
    Promise.race([probeDNS(), new Promise<{ error: string }>((resolve) => setTimeout(() => resolve({ error: "dns_timeout" }), 7000))]),
    probeDefault(token), probeIPv4(token),
  ]);
  return NextResponse.json({ tokenPresent: true, dns, standard, ipv4 }, { headers });
}
