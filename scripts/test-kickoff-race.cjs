// Local PostgreSQL lab only. Uses a fresh synthetic database and the actual route SQL.
const { Client } = require('pg');
const assert = require('node:assert/strict');
const read = file => require('node:fs').readFileSync(file, 'utf8');
const name = 'fixture_race_' + Date.now();
const client = database => new Client({database, host:'127.0.0.1', port:56583,
  user:'labadmin', ssl:false, statement_timeout:6000});
const setup = client('postgres'), a = client(name), b = client(name);
const actor = '10000000-0000-4000-8000-000000000001';
const player = '20000000-0000-4000-8000-000000000002';
const first = async (c, sql, args) => (await c.query(sql,args)).rows[0];
function save(c,id,admin) {
  const route = read('app/api/cutover/'+(admin?'admin':'save-prediction')+'/route.ts');
  const args = admin ? [id,'player',2,1,actor,'test'] : [id,player,2,1,false,false];
  let i=0;
  const sql = route.split(admin?'const recorded = await sql`':'const saved = await sql`')[1]
    .split('`')[0].replace(/\$\{[^}]+\}/g,()=>'$'+(++i));
  return first(c,sql,args);
}
async function releaseAfterWait() {
  for(let i=0;i<100;i++){
    const {blocked}=await first(a,'SELECT $1::int=ANY(pg_blocking_pids($2)) blocked',[a.processID,b.processID]);
    if(blocked) return a.query('COMMIT');
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  throw Error('Expected a blocked second session');
}
async function run(){
  await setup.connect();
  await setup.query('CREATE DATABASE '+name);
  try {
    await a.connect(); await b.connect();
    await a.query(`
      CREATE SCHEMA cutover_auth; CREATE SCHEMA footy_cutover;
      CREATE TABLE footy_cutover.profiles(id uuid,role text,username text);
      INSERT INTO footy_cutover.profiles VALUES ('${actor}','admin','admin'),('${player}','participant','player');
      CREATE TABLE footy_cutover.stages(id int,is_current boolean,status text);
      INSERT INTO footy_cutover.stages VALUES(1,true,'published');
      CREATE TABLE footy_cutover.matches(id bigint PRIMARY KEY,stage_id int DEFAULT 1,status text DEFAULT 'scheduled',
        kickoff_at timestamptz DEFAULT '2090-12-20 17:00+03',deadline_at timestamptz DEFAULT '2090-12-20 17:00+03',
        pending_kickoff_date date,home_score int,away_score int,home_penalty_goals int,away_penalty_goals int);
      INSERT INTO footy_cutover.matches(id) SELECT generate_series(1,4);
      CREATE TABLE footy_cutover.predictions(id bigserial,match_id bigint,user_id uuid,home_pred int,away_pred int,
        created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),UNIQUE(match_id,user_id));
      CREATE TABLE cutover_auth.admin_prediction_audit(id bigserial,prediction_id bigint,match_id bigint,
        participant_id uuid,actor_id uuid,previous_home_pred int,previous_away_pred int,home_pred int,away_pred int,source_note text);
      CREATE TABLE cutover_auth.test_matches(match_id bigint);
      CREATE TABLE footy_cutover.points_ledger(match_id bigint);
      CREATE TABLE footy_cutover.match_scores(match_id bigint);
    `);
    for(const suffix of ['','-history']) await a.query(read('scripts/sql/admin-correct-kickoff'+suffix+'.sql'));
    for(const id of [1,2,3,4]){
      const admin=id>2, closeFirst=id%2===1;
      const close=(c,confirm=true)=>first(c,`SELECT cutover_auth.correct_kickoff(id,$1,xmin::text,
        '2020-12-19 17:00+03',$2,false) result FROM footy_cutover.matches WHERE id=$3`,[actor,confirm,id]).then(r=>r.result);
      assert.equal((await close(a,false)).error,'confirm_history');
      if(closeFirst && admin) await a.query(`INSERT INTO footy_cutover.predictions(match_id,user_id,home_pred,created_at,updated_at)
        VALUES(3,'${player}',0,'2020-01-01','2020-01-01')`);
      await a.query('BEGIN');
      const leading=await (closeFirst?close(a):save(a,id,admin));
      assert.ok(leading);
      const [waiting]=await Promise.all([closeFirst?save(b,id,admin):close(b),releaseAfterWait()]);
      if(closeFirst) assert.equal(waiting,undefined);
      assert.equal((closeFirst?leading:waiting).review_count,closeFirst?0:1);
      assert.equal(await save(a,id,admin),undefined);
      const audit=await first(a,`SELECT review_prediction_ids FROM cutover_auth.kickoff_audit
        WHERE match_id=$1 AND old_deadline=old_kickoff AND new_kickoff=effective_deadline
        AND effective_deadline='2020-12-19 17:00+03'`,[id]);
      const p=await first(a,'SELECT * FROM footy_cutover.predictions WHERE match_id=$1',[id]);
      assert.deepEqual(audit.review_prediction_ids,closeFirst?[]:[p.id]);
      assert.equal(p?.home_pred,closeFirst?(admin?0:undefined):2);
      console.log('PASS',admin?'delegated':'participant',closeFirst?'closure first':'prediction first');
    }
  } finally {
    await Promise.all([a.end(),b.end()]);
    await setup.query('DROP DATABASE '+name);
  }
}
run().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>setup.end());
