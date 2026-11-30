import type { NeonQueryFunction } from "@neondatabase/serverless";
import { sendTelegramViaAlternateIp, useTelegramAlternateIp } from "@/lib/cutover-telegram-transport";

export async function runTelegramGroupReminders(sql: NeonQueryFunction<false, false>, chatId: string, botToken: string, previewMatchId: string | null = null) {
  await sql`
    INSERT INTO cutover_auth.telegram_group_reminder_outbox(match_id, chat_id, window_key)
    SELECT m.id, ${chatId}::bigint, w.key
    FROM footy_cutover.matches m
    JOIN footy_cutover.stages s ON s.id=m.stage_id AND s.is_current AND s.status='published'
    CROSS JOIN (VALUES ('24h', interval '24 hours'), ('3h', interval '3 hours'),
                       ('30m', interval '30 minutes')) w(key, lead)
    WHERE m.status='scheduled' AND COALESCE(m.deadline_at,m.kickoff_at)>now()
      AND CASE WHEN ${previewMatchId}::bigint IS NULL THEN
        COALESCE(m.deadline_at,m.kickoff_at)-w.lead BETWEEN now()-interval '10 minutes' AND now()
      ELSE m.id=${previewMatchId}::bigint AND w.key='24h' END
      AND NOT EXISTS (SELECT 1 FROM cutover_auth.test_matches t WHERE t.match_id=m.id)
      AND EXISTS (
        SELECT 1 FROM footy_cutover.profiles p WHERE p.role='user'
        AND NOT EXISTS (SELECT 1 FROM footy_cutover.predictions pr WHERE pr.match_id=m.id AND pr.user_id=p.id)
      )
    ON CONFLICT(match_id,chat_id,window_key) DO NOTHING`;

  const jobs = await sql`
    WITH candidates AS (
      SELECT id FROM cutover_auth.telegram_group_reminder_outbox
      WHERE chat_id=${chatId}::bigint AND
        (state='queued' OR (state='claimed' AND claimed_at<now()-interval '2 minutes'))
      AND (${previewMatchId}::bigint IS NULL OR
          (match_id=${previewMatchId}::bigint AND window_key='24h' AND state='queued' AND attempts=0))
      ORDER BY created_at,id LIMIT ${previewMatchId ? 1 : 6} FOR UPDATE SKIP LOCKED
    )
    UPDATE cutover_auth.telegram_group_reminder_outbox o
    SET state='claimed',claimed_at=now(),attempts=o.attempts+1
    FROM candidates c WHERE o.id=c.id
    RETURNING o.id::text AS id,o.match_id::text AS match_id,o.window_key,o.attempts`;

  let sent = 0, failed = 0, cancelled = 0;
  for (const job of jobs) {
    const matches = await sql`
      SELECT h.name AS home,a.name AS away,COALESCE(m.deadline_at,m.kickoff_at) AS deadline
      FROM footy_cutover.matches m
      JOIN footy_cutover.stages s ON s.id=m.stage_id AND s.is_current AND s.status='published'
      JOIN footy_cutover.teams h ON h.id=m.home_team_id
      JOIN footy_cutover.teams a ON a.id=m.away_team_id
      WHERE m.id=${job.match_id}::bigint AND m.status='scheduled'
        AND COALESCE(m.deadline_at,m.kickoff_at)>now()
        AND NOT EXISTS (SELECT 1 FROM cutover_auth.test_matches t WHERE t.match_id=m.id)
        AND EXISTS (
          SELECT 1 FROM footy_cutover.profiles p WHERE p.role='user'
          AND NOT EXISTS (SELECT 1 FROM footy_cutover.predictions pr WHERE pr.match_id=m.id AND pr.user_id=p.id)
        )`;
    const match = matches[0];
    if (!match) {
      await sql`UPDATE cutover_auth.telegram_group_reminder_outbox SET state='cancelled'
        WHERE id=${job.id}::bigint AND state='claimed' AND attempts=${job.attempts}`;
      cancelled++;
      continue;
    }

    const deadline = new Intl.DateTimeFormat("ru-RU", {
      timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
    }).format(new Date(String(match.deadline)));
    const text = previewMatchId
      ? `Тестовое напоминание клуба. Матч «${match.home} — ${match.away}». Дедлайн: ${deadline} МСК. Действий не требуется.`
      : `⚽ Напоминание клуба. Матч «${match.home} — ${match.away}». Дедлайн: ${deadline} МСК. Проверь свой прогноз: https://www.murashevclub.ru`;
    const path = `/bot${botToken}/sendMessage`;
    const body = JSON.stringify({chat_id: chatId, text, disable_web_page_preview: true});
    try {
      if (useTelegramAlternateIp()) {
        await sendTelegramViaAlternateIp(path, body);
      } else {
        const response = await fetch(`https://api.telegram.org${path}`, {
          method: "POST", headers: {"Content-Type": "application/json"}, body,
          signal: AbortSignal.timeout(7000),
        });
        if (!response.ok || (await response.json())?.ok !== true) throw new Error("telegram_send_failed");
      }
    } catch {
      await sql`UPDATE cutover_auth.telegram_group_reminder_outbox
        SET state=CASE WHEN ${previewMatchId}::bigint IS NOT NULL OR attempts>=5 THEN 'cancelled' ELSE 'queued' END,last_error='delivery_failed'
        WHERE id=${job.id}::bigint AND state='claimed' AND attempts=${job.attempts}`;
      failed++;
      continue;
    }
    await sql`UPDATE cutover_auth.telegram_group_reminder_outbox SET state='sent',sent_at=now(),last_error=NULL
      WHERE id=${job.id}::bigint AND state='claimed' AND attempts=${job.attempts}`;
    sent++;
  }
  return {ok: true, claimed: jobs.length, sent, failed, cancelled};
}
