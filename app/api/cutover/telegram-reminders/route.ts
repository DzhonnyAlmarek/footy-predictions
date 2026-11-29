import { timingSafeEqual } from "node:crypto";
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
  if (!authorized(req.headers.get("authorization")?.replace(/^Bearer /,"") || null,process.env.CUTOVER_REMINDER_CRON_SECRET))
    return NextResponse.json({error:"forbidden"},{status:403,headers});
  const botToken = process.env.CUTOVER_TELEGRAM_BOT_TOKEN;
  if (!botToken) return NextResponse.json({error:"bot_unconfigured"},{status:503,headers});
  try {
    const sql = neon(process.env.CUTOVER_AUTH_DATABASE_URL!);
    // Per-match deadlines, not tour dates. Only explicit opt-in participants.
    // 10-minute windows allow for a 5-minute scheduler with reasonable jitter.
    // No prediction values are exposed in Telegram.
    await sql`
      INSERT INTO cutover_auth.telegram_reminder_outbox(match_id,user_id,window_key)
      SELECT m.id, pref.user_id, reminder_window.window_key
      FROM footy_cutover.matches m
      JOIN footy_cutover.stages s ON s.id=m.stage_id AND s.is_current=true AND s.status='published'
      CROSS JOIN cutover_auth.telegram_preferences pref
      CROSS JOIN (VALUES ('24h'::text,interval '24 hours'),
                         ('3h'::text,interval '3 hours'),
                         ('30m'::text,interval '30 minutes')) AS reminder_window(window_key,before_deadline)
      WHERE m.status='scheduled'
        AND pref.enabled=true AND pref.chat_id IS NOT NULL
        AND COALESCE(m.deadline_at,m.kickoff_at)>now()
        AND COALESCE(m.deadline_at,m.kickoff_at) - reminder_window.before_deadline BETWEEN now()-interval '10 minutes' AND now()
        AND NOT EXISTS (SELECT 1 FROM footy_cutover.predictions p WHERE p.match_id=m.id AND p.user_id=pref.user_id)
        AND NOT EXISTS (SELECT 1 FROM cutover_auth.test_matches tm WHERE tm.match_id=m.id)
      ON CONFLICT(match_id,user_id,window_key) DO NOTHING`;
    // Keep a single HTTP invocation below the 60s bound: at most 6 jobs * 7s Telegram timeout.
    // A worker acquires each message once (with a lease for crashed workers).
    const claimed = await sql`
      WITH candidates AS (
        SELECT o.id FROM cutover_auth.telegram_reminder_outbox o
        WHERE o.state='queued' OR (o.state='claimed' AND o.claimed_at<now()-interval '2 minutes')
        ORDER BY o.created_at,o.id LIMIT 6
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
          AND NOT EXISTS (SELECT 1 FROM footy_cutover.predictions p WHERE p.match_id=m.id AND p.user_id=${userId}::uuid)
          AND NOT EXISTS (SELECT 1 FROM cutover_auth.test_matches tm WHERE tm.match_id=m.id)
        LIMIT 1`;
      if (!current[0]) {
        await sql`UPDATE cutover_auth.telegram_reminder_outbox SET state='cancelled' WHERE id=${id}::bigint AND state='claimed'`;
        cancelled++;continue;
      }
      const m=current[0];
      const deadline=new Intl.DateTimeFormat("ru-RU",{timeZone:"Europe/Moscow",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}).format(new Date(String(m.deadline)));
      const label=job.window_key==="24h"?"за сутки":job.window_key==="3h"?"за 3 часа":"за 30 минут";
      const message=`⚽ Клуб им. А.Н. Мурашева. Напоминание ${label} до срока подачи: нет сохранённого прогноза на матч «${m.home_team} — ${m.away_team}». Дедлайн: ${deadline} МСК. Войди на murashevclub.ru и проверь сохранение.`;
      try {
        const res=await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`,{
          method:"POST",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({chat_id:m.chat_id,text:message,disable_web_page_preview:true}),
          signal:AbortSignal.timeout(7000)
        });
        if (!res.ok) throw new Error("telegram_http_"+res.status);
        await sql`UPDATE cutover_auth.telegram_reminder_outbox SET state='sent',sent_at=now(),last_error=NULL
          WHERE id=${id}::bigint AND state='claimed'`;sent++;
      } catch {
        await sql`UPDATE cutover_auth.telegram_reminder_outbox
          SET state=CASE WHEN attempts>=5 THEN 'cancelled' ELSE 'queued' END,last_error='delivery_failed'
          WHERE id=${id}::bigint AND state='claimed'`;failed++;
      }
    }
    return NextResponse.json({ok:true,claimed:claimed.length,sent,failed,cancelled},{headers});
  } catch {
    return NextResponse.json({ok:false,error:"reminder_unavailable"},{status:503,headers});
  }
}
