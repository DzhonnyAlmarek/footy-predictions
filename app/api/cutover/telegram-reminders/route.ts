import { validateTelegramSettings, reminderWindowKey, renderTelegramTemplate } from "@/lib/cutover-telegram-settings";
import type { TelegramSettings } from "@/lib/cutover-telegram-settings";
import { runTelegramGroupReminders } from "@/lib/cutover-telegram-group-reminders";
import { createHmac, timingSafeEqual } from "node:crypto";
import { sendTelegramViaAlternateIp, useTelegramAlternateIp } from "@/lib/cutover-telegram-transport";
import { NextRequest, NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";
import { cutoverAuthEnabled } from "@/lib/cutover-participant-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
function authorized(actual: string | null, secret: string | undefined) {
  if (!actual || !secret || secret.length < 32) return false;
  const a = Buffer.from(actual), b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a,b);
}
export async function POST(req: NextRequest) {
  const headers = { "Cache-Control": "no-store" };
  if (!cutoverAuthEnabled() || process.env.ENABLE_CUTOVER_TELEGRAM !== "true")
    return NextResponse.json({error:"disabled"},{status:404,headers});
  const preview = process.env.DEPLOY_TARGET === "yandex-neon-cutover-preview";
  const secret = process.env.CUTOVER_REMINDER_CRON_SECRET;
  const manualAction = req.headers.get("x-cutover-diagnostic-action") === "run-reminder-for-ken";
  const groupPreview = preview &&
    req.headers.get("x-cutover-diagnostic-action") === "run-group-reminder-preview";
  let timerMatch: string | null = null;
  if (preview && !manualAction && !groupPreview) {
    const event = (await req.json().catch(() => null))?.messages?.[0];
    const payload = event?.details?.payload;
    const fields = typeof payload === "string" && payload.length <= 128
      ? /^ken-preview-timer:(411):(\d{10}):([a-f0-9]{64})$/.exec(payload)
      : null;
    const nowSeconds = Math.floor(Date.now() / 1000);
    const expires = Number(fields?.[2]);
    if (secret && secret.length >= 32 && fields &&
        event.event_metadata?.event_type === "yandex.cloud.events.serverless.triggers.TimerMessage" &&
        event.event_metadata?.folder_id === "b1gtdrn5t149v0ckl6ql" &&
        expires >= nowSeconds && expires <= nowSeconds + 1200) {
      const expected = createHmac("sha256", secret)
        .update(`ken-preview-timer:${fields[1]}:${fields[2]}`).digest("hex");
      if (authorized(fields[3], expected)) timerMatch = fields[1];
    }
  }
  const credential = preview ? req.headers.get("x-cutover-diagnostic-secret")
    : req.headers.get("x-cutover-reminder-secret") ??
      (req.headers.get("authorization")?.replace(/^Bearer /,"") || null);
  if (!timerMatch && (!authorized(credential, secret) || (preview && !manualAction && !groupPreview)))
    return NextResponse.json({error:"forbidden"},{status:403,headers});
  const botToken = process.env.CUTOVER_TELEGRAM_BOT_TOKEN;
  if (!botToken) return NextResponse.json({error:"bot_unconfigured"},{status:503,headers});
  try {
    const sql = neon(process.env.CUTOVER_AUTH_DATABASE_URL!);
    const groupChatId = process.env.CUTOVER_TELEGRAM_GROUP_CHAT_ID?.trim();
    if (groupPreview) {
      const matchId = req.headers.get("x-cutover-preview-match-id");
      if (groupChatId !== "-5011165096" || !matchId || !/^[1-9]\d{0,14}$/.test(matchId))
        return NextResponse.json({error:"invalid_group_preview_target"},{status:400,headers});
      return NextResponse.json(await runTelegramGroupReminders(sql, groupChatId, botToken, matchId), {headers});
    }
    let settings: TelegramSettings | null = null;
    let groupResult = {ok:true,claimed:0,sent:0,failed:0,cancelled:0};
    if (!preview) {
      const rows = await sql`SELECT enabled,group_enabled,personal_enabled,group_chat_id,reminder_minutes,only_missing,template,revision::text FROM cutover_auth.telegram_admin_settings WHERE singleton`;
      settings = validateTelegramSettings(rows[0]);
      if (!settings) return NextResponse.json({error:"settings_unavailable"},{status:503,headers});
      if (!settings.enabled) return NextResponse.json({ok:true,paused:true,claimed:0,sent:0,failed:0,cancelled:0},{headers});
      if (settings.group_enabled) groupResult = await runTelegramGroupReminders(sql,settings.group_chat_id,botToken,null,settings,settings.personal_enabled?3:6);
      if (!settings.personal_enabled) return NextResponse.json(groupResult,{headers});
    }
    const windows = (settings?.reminder_minutes ?? [1440,180,30]).map(minutes=>({key:reminderWindowKey(minutes),minutes}));
    const onlyMissing = settings?.only_missing ?? true;
    const recipients = preview ? await sql`
      SELECT p.id::text AS id FROM footy_cutover.profiles p
      JOIN cutover_auth.telegram_preferences pref ON pref.user_id=p.id
      JOIN cutover_auth.participant_credentials c ON c.user_id=p.id
      WHERE lower(p.username) IN ('кен', 'ken') AND c.enabled
        AND pref.enabled AND pref.chat_id IS NOT NULL LIMIT 2` : [];
    if (preview && recipients.length !== 1)
      return NextResponse.json({error:"test_recipient_unavailable"},{status:409,headers});
    const testRecipient = preview ? String(recipients[0].id) : null;
    // Per-match deadlines, not tour dates. Only explicit opt-in participants.
    // 10-minute windows allow for a 5-minute scheduler with reasonable jitter.
    // No prediction values are exposed in Telegram.
    await sql`
      INSERT INTO cutover_auth.telegram_reminder_outbox(match_id,user_id,window_key)
      SELECT m.id, pref.user_id, reminder_window.key
      FROM footy_cutover.matches m
      JOIN footy_cutover.stages s ON s.id=m.stage_id AND s.is_current=true AND s.status='published'
      CROSS JOIN cutover_auth.telegram_preferences pref
      CROSS JOIN jsonb_to_recordset(${JSON.stringify(windows)}::jsonb) AS reminder_window(key text,minutes integer)
      WHERE m.status='scheduled'
        AND (${timerMatch}::bigint IS NULL OR m.id=${timerMatch}::bigint)
        AND (${testRecipient}::uuid IS NULL OR pref.user_id=${testRecipient}::uuid)
        AND pref.enabled=true AND pref.chat_id IS NOT NULL
        AND COALESCE(m.deadline_at,m.kickoff_at)>now()
        AND CASE WHEN ${preview}::boolean THEN
          reminder_window.key='24h' AND NOT EXISTS (
            SELECT 1 FROM cutover_auth.telegram_reminder_outbox existing
            WHERE existing.match_id=m.id AND existing.user_id=pref.user_id
              AND existing.window_key=reminder_window.key
          )
          ELSE COALESCE(m.deadline_at,m.kickoff_at) - make_interval(mins=>reminder_window.minutes)
            BETWEEN now()-interval '10 minutes' AND now()
          END
        AND (NOT ${onlyMissing}::boolean OR NOT EXISTS (SELECT 1 FROM footy_cutover.predictions p WHERE p.match_id=m.id AND p.user_id=pref.user_id))
        AND NOT EXISTS (SELECT 1 FROM cutover_auth.test_matches tm WHERE tm.match_id=m.id)
      ORDER BY COALESCE(m.deadline_at,m.kickoff_at), m.id, pref.user_id, reminder_window.key
      LIMIT ${preview ? 1 : null}::integer
      ON CONFLICT(match_id,user_id,window_key) DO NOTHING`;
    if (!(preview)) await sql`
      UPDATE cutover_auth.telegram_reminder_outbox SET state='cancelled',last_error='delivery_unconfirmed_no_retry'
      WHERE state='claimed' AND claimed_at<now()-interval '2 minutes'`;
    // Keep a single HTTP invocation below the 60s bound: at most 6 jobs * 7s Telegram timeout.
    // A worker acquires each message once (with a lease for crashed workers).
    const claimed = await sql`
      WITH candidates AS (
        SELECT o.id FROM cutover_auth.telegram_reminder_outbox o
        WHERE o.state='queued' AND o.attempts=0
          AND (${testRecipient}::uuid IS NULL OR o.user_id=${testRecipient}::uuid)
          AND (${timerMatch}::bigint IS NULL OR o.match_id=${timerMatch}::bigint)
        AND (${preview}::boolean OR o.window_key IN (SELECT value->>'key' FROM jsonb_array_elements(${JSON.stringify(windows)}::jsonb)))
        ORDER BY o.created_at,o.id LIMIT ${preview ? 1 : settings?.group_enabled ? 3 : 6}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE cutover_auth.telegram_reminder_outbox o
      SET state='claimed',claimed_at=now(),attempts=o.attempts+1
      FROM candidates c WHERE o.id=c.id
      RETURNING o.id::text AS id,o.match_id::text AS match_id,o.user_id::text AS user_id,
                o.window_key,o.attempts`;
    let sent=0,failed=0,cancelled=0;
    for (const job of claimed) {
      const matchId=String(job.match_id),userId=String(job.user_id),id=String(job.id);
      // Recheck immediately before send: user might have saved their prediction
      // or withdrawn consent since the reminder was queued.
      const current = await sql`
        SELECT pref.chat_id::text AS chat_id,h.name AS home_team,a.name AS away_team,
               COALESCE(m.deadline_at,m.kickoff_at) AS deadline
        FROM footy_cutover.matches m
        JOIN footy_cutover.stages s ON s.id=m.stage_id AND s.is_current=true AND s.status='published'
        JOIN cutover_auth.telegram_preferences pref ON pref.user_id=${userId}::uuid
          AND pref.enabled=true AND pref.chat_id IS NOT NULL
        JOIN footy_cutover.teams h ON h.id=m.home_team_id
        JOIN footy_cutover.teams a ON a.id=m.away_team_id
        WHERE m.id=${matchId}::bigint AND m.status='scheduled'
          AND COALESCE(m.deadline_at,m.kickoff_at)>now()
          AND (${preview}::boolean OR EXISTS (
            SELECT 1 FROM jsonb_to_recordset(${JSON.stringify(windows)}::jsonb) AS w(key text,minutes integer)
            WHERE w.key=${String(job.window_key)} AND COALESCE(m.deadline_at,m.kickoff_at)-make_interval(mins=>w.minutes)
              BETWEEN now()-interval '10 minutes' AND now()
          ))
          AND (${preview}::boolean OR EXISTS (SELECT 1 FROM cutover_auth.telegram_admin_settings cfg WHERE cfg.singleton AND cfg.enabled AND cfg.personal_enabled AND cfg.revision=${settings?.revision ?? '0'}::bigint))
          AND (NOT ${onlyMissing}::boolean OR NOT EXISTS (SELECT 1 FROM footy_cutover.predictions p WHERE p.match_id=m.id AND p.user_id=${userId}::uuid))
          AND NOT EXISTS (SELECT 1 FROM cutover_auth.test_matches tm WHERE tm.match_id=m.id)
        LIMIT 1`;
      if (!current[0]) {
        await sql`UPDATE cutover_auth.telegram_reminder_outbox SET state='cancelled' WHERE id=${id}::bigint AND state='claimed' AND attempts=${job.attempts}`;
        cancelled++;continue;
      }
      const m=current[0];
      const deadline=new Intl.DateTimeFormat("ru-RU",{timeZone:"Europe/Moscow",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}).format(new Date(String(m.deadline)));
      const message=renderTelegramTemplate(settings?.template ?? "⚽ Напоминание клуба. Матч «{матч}». Дедлайн: {дедлайн} МСК. {сайт}", `${m.home_team} — ${m.away_team}`, deadline);
      try {
        const path = `/bot${botToken}/sendMessage`;
        const body = JSON.stringify({chat_id:m.chat_id,text:preview ? `Тестовое напоминание клуба. Матч «${m.home_team} — ${m.away_team}». Дедлайн: ${deadline} МСК. Действий не требуется.` : message,disable_web_page_preview:true});
        if (useTelegramAlternateIp()) {
          await sendTelegramViaAlternateIp(path, body);
        } else {
          const res = await fetch(`https://api.telegram.org${path}`, {
            method:"POST",headers:{"Content-Type":"application/json"},body,
            signal:AbortSignal.timeout(7000)
          });
          if (!res.ok || (await res.json())?.ok !== true) throw new Error("telegram_send_failed");
        }
        await sql`UPDATE cutover_auth.telegram_reminder_outbox SET state='sent',sent_at=now(),last_error=NULL
          WHERE id=${id}::bigint AND state='claimed' AND attempts=${job.attempts}`;sent++;
      } catch {
        await sql`UPDATE cutover_auth.telegram_reminder_outbox
          SET state='cancelled',last_error='delivery_unconfirmed_no_retry'
          WHERE id=${id}::bigint AND state='claimed' AND attempts=${job.attempts}`;failed++;
      }
    }
    if (timerMatch) console.info("preview_telegram_timer", { claimed: claimed.length, sent, failed, cancelled });
    return NextResponse.json({ok:true,claimed:claimed.length+groupResult.claimed,sent:sent+groupResult.sent,failed:failed+groupResult.failed,cancelled:cancelled+groupResult.cancelled},{headers});
  } catch {
    return NextResponse.json({ok:false,error:"reminder_unavailable"},{status:503,headers});
  }
}
