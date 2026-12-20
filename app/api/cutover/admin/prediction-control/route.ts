import { NextRequest, NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";
import { authenticatedCutoverIdentity,cutoverAuthEnabled,CUTOVER_COOKIE,CUTOVER_HEADERS } from "@/lib/cutover-participant-server";

export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function GET(req:NextRequest) {
  if (!cutoverAuthEnabled()) return NextResponse.json({error:"disabled"},{status:404,headers:CUTOVER_HEADERS});
  try {
    const identity=await authenticatedCutoverIdentity(req.cookies.get(CUTOVER_COOKIE)?.value);
    if (!identity) return NextResponse.json({error:"unauthorized"},{status:401,headers:CUTOVER_HEADERS});
    if (identity.role!=="admin") return NextResponse.json({error:"forbidden"},{status:403,headers:CUTOVER_HEADERS});
    const sql=neon(process.env.CUTOVER_AUTH_DATABASE_URL!);
    const rows=await sql`
      SELECT m.id::text AS match_id, t.name AS tour_name, t.tour_no,
             h.name AS home_team,a.name AS away_team,
             COALESCE(m.deadline_at,m.kickoff_at) AS deadline,
             m.status,p.username,
             (pr.id IS NOT NULL) AS saved,
             (COALESCE(m.deadline_at,m.kickoff_at)>now() AND m.status='scheduled') AS open
      FROM footy_cutover.matches m
      JOIN footy_cutover.stages s ON s.id=m.stage_id AND s.is_current=true AND s.status='published'
      JOIN footy_cutover.tours t ON t.id=m.tour_id
      JOIN footy_cutover.teams h ON h.id=m.home_team_id
      JOIN footy_cutover.teams a ON a.id=m.away_team_id
      CROSS JOIN footy_cutover.profiles p
      LEFT JOIN footy_cutover.predictions pr ON pr.match_id=m.id AND pr.user_id=p.id
      WHERE p.role='user'
        AND NOT EXISTS (SELECT 1 FROM cutover_auth.test_matches tm WHERE tm.match_id=m.id)
      ORDER BY t.tour_no,m.kickoff_at,m.id,p.username
      LIMIT 1000`;
    // Never return the prediction score to the admin coverage dashboard.
    return NextResponse.json({ok:true,rows},{headers:CUTOVER_HEADERS});
  } catch {return NextResponse.json({error:"unavailable"},{status:503,headers:CUTOVER_HEADERS});}
}
