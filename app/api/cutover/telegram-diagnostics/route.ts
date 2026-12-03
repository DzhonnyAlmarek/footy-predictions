import { timingSafeEqual } from "node:crypto";
import { lookup, resolve4, resolve6 } from "node:dns/promises";
import https from "node:https";
import { neon } from "@neondatabase/serverless";
import { cutoverAuthEnabled } from "@/lib/cutover-participant-server";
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

type NetworkProbe = {
  connected: boolean;
  tcp: boolean;
  tls: boolean;
  httpStatus?: number;
  phase: "tcp" | "tls" | "http" | "complete";
  errorType?: string;
};

// Fixed hosts and paths: no caller-controlled destination, redirect, payload or secret.
function probeHTTPS(hostname: "ya.ru" | "api.telegram.org" | "149.154.167.220", path: string): Promise<NetworkProbe> {
  return new Promise((resolve) => {
    let tcp = false;
    let tls = false;
    let settled = false;
    let request: ReturnType<typeof https.get> | undefined;
    const finish = (result: NetworkProbe) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    try {
      const servername = hostname === "149.154.167.220" ? "api.telegram.org" : hostname;
      request = https.get({
        protocol: "https:",
        hostname,
        servername,
        rejectUnauthorized: true,
        path,
        family: 4,
        timeout: 6500,
        agent: false,
        headers: { Host: servername, "User-Agent": "MurashevClub-ConnectivityCheck/1" },
      }, (response) => {
        response.resume();
        finish({
          connected: true,
          tcp,
          tls,
          httpStatus: response.statusCode || 0,
          phase: "complete",
        });
      });
      request.on("socket", (socket) => {
        socket.on("connect", () => { tcp = true; });
        socket.on("secureConnect", () => { tls = true; });
      });
      request.on("timeout", () => request?.destroy(new Error("network_timeout")));
      request.on("error", (error: Error) => finish({
        connected: false,
        tcp,
        tls,
        phase: !tcp ? "tcp" : !tls ? "tls" : "http",
        errorType: error.message === "network_timeout" ? "TimeoutError" : errorType(error),
      }));
    } catch (error) {
      finish({ connected: false, tcp, tls, phase: "tcp", errorType: errorType(error) });
    }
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
  const [dns, standard, ipv4, connectivity] = await Promise.all([
    Promise.race([probeDNS(), new Promise<{ error: string }>((resolve) => setTimeout(() => resolve({ error: "dns_timeout" }), 7000))]),
    probeDefault(token), probeIPv4(token),
    Promise.all([
      probeHTTPS("ya.ru", "/"),
      probeHTTPS("api.telegram.org", `/bot${token}/getMe`),
      probeHTTPS("149.154.167.220", "/"),
      probeHTTPS("149.154.167.220", `/bot${token}/getMe`),
    ]).then(([control, telegram, telegramAlternate, telegramAlternateGetMe]) => ({
      control, telegram, telegramAlternate, telegramAlternateGetMe,
    })),
  ]);
  return NextResponse.json({ tokenPresent: true, dns, standard, ipv4, connectivity }, { headers });
}

export async function POST(req: NextRequest) {
  const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
  const reply = (body: object, status: number) => NextResponse.json(body, { headers, status });
  if (process.env.DEPLOY_TARGET !== "yandex-neon-cutover-preview" ||
      process.env.ENABLE_CUTOVER_PREVIEW !== "true" ||
      process.env.ENABLE_CUTOVER_TELEGRAM !== "true" || !cutoverAuthEnabled()) {
    return reply({ error: "not_found" }, 404);
  }
  if (!matchesSecret(req.headers.get("x-cutover-diagnostic-secret"), process.env.CUTOVER_REMINDER_CRON_SECRET) ||
      req.headers.get("x-cutover-diagnostic-action") !== "send-test-to-ken") {
    return reply({ error: "forbidden" }, 403);
  }
  const token = process.env.CUTOVER_TELEGRAM_BOT_TOKEN;
  if (!token) return reply({ error: "bot_token_missing" }, 503);
  try {
    const sql = neon(process.env.CUTOVER_AUTH_DATABASE_URL!);
    const recipients = await sql`
      SELECT pref.chat_id::text AS chat_id
      FROM cutover_auth.telegram_preferences pref
      JOIN footy_cutover.profiles p ON p.id=pref.user_id
      JOIN cutover_auth.participant_credentials c ON c.user_id=p.id
      WHERE lower(p.username) IN ('кен', 'ken') AND c.enabled
        AND pref.enabled AND pref.chat_id IS NOT NULL
      LIMIT 2`;
    if (recipients.length !== 1) return reply({ error: "test_recipient_unavailable" }, 409);
    const body = JSON.stringify({
      chat_id: recipients[0].chat_id,
      text: "Тестовое сообщение клуба им. А.Н. Мурашева. Действий не требуется.",
    });
    const result = await new Promise<{ status: number; accepted: boolean; messageId?: number }>((resolve, reject) => {
      const request = https.request({
        hostname: "149.154.167.220",
        servername: "api.telegram.org",
        rejectUnauthorized: true,
        method: "POST",
        path: `/bot${token}/sendMessage`,
        agent: false,
        signal: AbortSignal.timeout(7000),
        headers: { Host: "api.telegram.org", "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body) },
      }, (response) => {
        let data = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => {
          data += chunk;
          if (data.length > 16384) request.destroy(new Error("telegram_response_too_large"));
        });
        response.on("error", reject);
        response.on("end", () => {
          const status = response.statusCode ?? 0;
          try {
            const payload = JSON.parse(data);
            const messageId = payload?.result?.message_id;
            const accepted = status === 200 && payload?.ok === true && Number.isSafeInteger(messageId);
            resolve({ status, accepted, messageId: accepted ? messageId : undefined });
          } catch { resolve({ status, accepted: false }); }
        });
      });
      request.on("error", reject);
      request.end(body);
    });
    return reply(result, result.accepted ? 200 : 502);
  } catch {
    return reply({ error: "test_delivery_unconfirmed" }, 502);
  }
}
