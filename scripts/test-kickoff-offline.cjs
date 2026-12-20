// Run from the project root. Only ephemeral PGlite fixtures, no network/credentials.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const ts = require('typescript');
const support = require('node:module').createRequire(path.resolve(
  process.env.KICKOFF_TEST_TOOLS || '.', 'package.json'));
const {PGlite} = support('@electric-sql/pglite');
const React = support('react');
const {act, create} = support('react-test-renderer');
const read = file=>fs.readFileSync(file,'utf8');
const db = new PGlite();
const one = async (q,args=[]) => (await db.query(q,args)).rows[0];
const actor = '00000000-0000-4000-8000-000000000001';
const env = {ENABLE_CUTOVER_ADMIN_WRITES:'true',CUTOVER_AUTH_ORIGIN:'https://test.invalid'};
let role = 'admin';
const sql = async (parts,...values) => (await db.query(
  parts.reduce((s,p,i)=>s+(i?'$'+i:'')+p,''),values)).rows;
const imports = {
  'react':React,'react/jsx-runtime':support('react/jsx-runtime'),
  'next/server':{NextResponse:{json:(data,{status})=>({status,ok:status===200,json:async()=>data})}},
  '@neondatabase/serverless':{neon:()=>sql},
  '@/lib/cutover-participant-server':{
    cutoverAuthEnabled:()=>true, authenticatedCutoverIdentity:async()=>({role,userId:actor})
  }
};
function load(file,fetch){
  const js=ts.transpileModule(read(file),{fileName:file,compilerOptions:{
    target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out={};
  new Function('exports','require','process','fetch',js)(out,k=>{
    assert.ok(imports[k],k);return imports[k];
  },{env},fetch);
  return out;
}
const {POST}=load('app/api/cutover/admin/route.ts');
const post=body=>POST({cookies:{get:()=>null},headers:{get:k=>k==='origin'?env.CUTOVER_AUTH_ORIGIN:null},
  text:async()=>JSON.stringify(body)});
const row=id=>one('SELECT *,xmin::text AS kickoff_version FROM footy_cutover.matches WHERE id=$1',[id]);
const iso=s=>new Date(s+'Z').toISOString();
const input=(id,version,at,confirm=true)=>({action:'correct_kickoff',match_id:String(id),
  version,kickoff_at:iso(at),confirm_history:confirm});
const submit=async body=>(await post(body)).json();
const related=async()=>one(`SELECT
  (SELECT jsonb_agg(p) FROM footy_cutover.predictions p) predictions,
  (SELECT jsonb_agg(p) FROM footy_cutover.points_ledger p) ledger,
  (SELECT jsonb_agg(p) FROM footy_cutover.match_scores p) scores,
  (SELECT jsonb_agg(p) FROM cutover_auth.telegram_group_reminder_outbox p) group_jobs,
  (SELECT jsonb_agg(p) FROM cutover_auth.telegram_reminder_outbox p) personal_jobs`);
async function run(){
 await db.exec(`
 CREATE SCHEMA cutover_auth; CREATE SCHEMA footy_cutover;
 CREATE TABLE footy_cutover.profiles(id uuid PRIMARY KEY,role text);
 INSERT INTO footy_cutover.profiles VALUES ('${actor}','admin');
 CREATE TABLE footy_cutover.matches(id bigint PRIMARY KEY,status text,kickoff_at timestamptz,
   deadline_at timestamptz, pending_kickoff_date date, tour_id bigint DEFAULT 7,
   stage_id bigint DEFAULT 3,home_score int,away_score int,
   home_penalty_goals int NOT NULL DEFAULT 0,away_penalty_goals int NOT NULL DEFAULT 0);
 CREATE TABLE cutover_auth.test_matches(match_id bigint);
 CREATE TABLE footy_cutover.predictions(match_id bigint,value text,id bigserial,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
 CREATE TABLE footy_cutover.points_ledger(match_id bigint,points int);
 CREATE TABLE footy_cutover.match_scores(match_id bigint,value int);
 CREATE TABLE cutover_auth.telegram_group_reminder_outbox(match_id bigint,state text);
 CREATE TABLE cutover_auth.telegram_reminder_outbox(match_id bigint,state text);
 INSERT INTO footy_cutover.matches(id,status,kickoff_at,deadline_at,pending_kickoff_date) VALUES
 (1,'finished','2020-05-01 20:00Z',NULL,NULL),
 (2,'scheduled','2090-05-01 20:00Z','2090-05-01 19:00Z',NULL),
 (3,'scheduled','2020-05-01 20:00Z','2020-05-01 19:00Z',NULL),
 (4,'scheduled',NULL,NULL,'2090-05-01'),
 (5,'scheduled','2090-05-01 20:00Z',NULL,NULL),
 (6,'scheduled','2090-05-01 20:00Z',NULL,NULL),
 (7,'scheduled','2020-06-01 20:00Z','2020-06-01 20:00Z',NULL);
 UPDATE footy_cutover.matches SET home_score=3,away_score=1,home_penalty_goals=1,away_penalty_goals=0 WHERE id=1;
 INSERT INTO cutover_auth.test_matches VALUES(6);
 INSERT INTO footy_cutover.predictions VALUES (1,'3:1'),(2,'2:2'),(3,'1:0');
 INSERT INTO footy_cutover.points_ledger VALUES(1,0),(1,4);
 INSERT INTO footy_cutover.match_scores VALUES(1,4);
 INSERT INTO cutover_auth.telegram_group_reminder_outbox VALUES(1,'sent'),(2,'sent');
 INSERT INTO cutover_auth.telegram_reminder_outbox VALUES(2,'sent');
 `);
 // Load only into this temporary in-memory test database.
 await db.exec(read('scripts/sql/admin-correct-kickoff.sql'));
 await db.exec(read('scripts/sql/admin-correct-kickoff-history.sql'));
 const before=await related();
 const past=await row(1);
 const change=input(1,past.kickoff_version,'2020-04-30T21:15');
 role='participant';assert.equal((await post(change)).status,403);role='admin';
 assert.equal((await submit({...change,confirm_history:false})).error,'confirm_history');
 assert.equal((await submit({...change,deadline_at:change.kickoff_at})).error,'invalid_schedule');
 assert.equal((await submit({...change,kickoff_at:'2026-02-30T12:00:00.000Z'})).error,'invalid_schedule');
 assert.equal((await submit({...change,kickoff_at:iso('2090-01-01T10:00')})).error,'scored_future');
 assert.equal((await submit({...change,action:'reschedule_match'})).error,'stale');
 assert.equal((await submit(change)).ok,true);
 const edited=await row(1);
 assert.deepEqual(edited,{...past,kickoff_at:new Date(change.kickoff_at),deadline_at:past.kickoff_at,
   kickoff_version:edited.kickoff_version});
 assert.equal((await submit(change)).error,'stale');
 const audit=await one('SELECT * FROM cutover_auth.kickoff_audit WHERE match_id=1');
 assert.equal(audit.actor_id,actor);assert.deepEqual(audit.old_kickoff,past.kickoff_at);
 assert.deepEqual(audit.new_kickoff,edited.kickoff_at);assert.equal(audit.historical,true);
 const future=await row(2);
 const move=input(2,future.kickoff_version,'2090-05-01T21:15',false);
 assert.equal((await submit({...move,kickoff_at:iso('2090-05-01T18:00')})).error,'before_deadline');
 const double=await Promise.all([submit(move),submit({...move,kickoff_at:iso('2090-05-02T10:00')})]);
 assert.equal(double.filter(x=>x.ok).length,1);assert.equal(double.filter(x=>x.error==='stale').length,1);
 assert.deepEqual((await row(2)).deadline_at,future.deadline_at);
 const closed=await row(3);
 assert.equal((await submit(input(3,closed.kickoff_version,'2090-02-02T18:00'))).ok,true);
 const {open,due}=await one(`SELECT coalesce(deadline_at,kickoff_at)>now() AS open,
   kickoff_at<=now() AND coalesce(deadline_at,kickoff_at)<=now() AS due FROM footy_cutover.matches WHERE id=3`);
 assert.equal(open,false);assert.equal(due,false);
 const pending=input(4,(await row(4)).kickoff_version,'2090-05-01T21:00',false);
 assert.equal((await submit(pending)).error,'invalid_schedule');
 assert.equal((await submit({...pending,action:'assign_kickoff'})).ok,true);
 assert.equal((await row(4)).pending_kickoff_date,null);
 assert.equal((await submit(input(6,(await row(6)).kickoff_version,'2091-02-02T01:00'))).error,'missing');
 const implicit=await row(5);
 assert.equal((await submit(input(5,implicit.kickoff_version,'2090-05-02T12:00',false))).ok,true);
 assert.deepEqual((await row(5)).deadline_at,implicit.kickoff_at);
 assert.deepEqual(await related(),before);
 console.log('PASS API, history, status, scores, predictions, cutoff, stale writes, pending, audit and queues');
 const fixture=await row(7);
 const match={...fixture,id:'7',kickoff_at:fixture.kickoff_at.toISOString(),deadline_at:fixture.deadline_at.toISOString(),
   home_team:'Барселона',away_team:'Реал Сосьедад'};
 let saved=null;
 const Editor=load('app/cutover-participant/kickoff-editor.tsx',(url,opts)=>{
   assert.equal(url,'/api/cutover/admin');return post(JSON.parse(opts.body));
 }).default;
 let view;
 await act(async()=>{view=create(React.createElement(Editor,{match,busy:false,setBusy:()=>{},onSaved:async r=>{saved=r;}}));});
 const root=view.root;
 act(()=>root.findByType('button').props.onClick());
 const date=root.findByProps({type:'datetime-local'});
 assert.equal(date.props.value,'2020-06-01T23:00');
 assert.equal(root.findByProps({type:'submit'}).props.disabled,true);
 const check=()=>root.findByProps({type:'checkbox'}).props.onChange({target:{checked:true}});
 act(check);
 act(()=>date.props.onChange({target:{value:'2020-06-02T00:15'}}));
 assert.equal(root.findByProps({type:'checkbox'}).props.checked,false);
 act(check);
 const save=()=>root.findByType('form').props.onSubmit({preventDefault(){}});
 role='participant';await act(save);role='admin';
 assert.match(root.findByProps({role:'alert'}).children.join(''),/вход/);
 await act(save);
 assert.match(root.findByProps({role:'status'}).children.join(''),/Сохранено/);
 assert.equal(new Date(saved.kickoff_at).toISOString(),'2020-06-01T21:15:00.000Z');
 assert.deepEqual((await row(7)).deadline_at,fixture.deadline_at);
 const openFixture=await row(2);
 const scheduled={...match,id:'2',kickoff_version:openFixture.kickoff_version,
   kickoff_at:openFixture.kickoff_at.toISOString(),deadline_at:openFixture.deadline_at.toISOString()};
 act(()=>view.update(React.createElement(Editor,{match:scheduled,busy:false,setBusy:()=>{},onSaved:async r=>{saved=r;}})));
 act(()=>root.findByType('button').props.onClick());
 act(()=>root.findByProps({type:'datetime-local'}).props.onChange({target:{value:'2020-12-19T17:00'}}));
 assert.match(root.findByType('small').children.join(''),/закроется сразу/);
 assert.equal(root.findByProps({type:'checkbox'}).props.style.height,16);
 assert.equal(root.findByProps({type:'submit'}).props.disabled,true);
 act(check);
 await act(save);
 assert.equal(saved.review_count,1);
 assert.match(root.findByProps({role:'status'}).children.join(''),/Проверьте прогнозы/);
 const corrected=await row(2);
 assert.equal(corrected.deadline_at.toISOString(),'2020-12-19T14:00:00.000Z');
 assert.equal((await submit(input(2,corrected.kickoff_version,'2090-05-03T10:00'))).ok,true);
 assert.deepEqual((await row(2)).deadline_at,corrected.deadline_at);
 console.log('PASS openFixture to historical, review warning and no reopening');
 const version=(await row(7)).kickoff_version;
 await db.exec('ALTER TABLE cutover_auth.kickoff_audit ADD CONSTRAINT force_failure CHECK(false) NOT VALID');
 assert.equal((await submit(input(7,version,'2020-06-01T22:15'))).error,'constraint_conflict');
 assert.equal((await row(7)).kickoff_version,version);
 assert.deepEqual(await related(),before);
 assert.equal((await one('SELECT count(*)::int AS n FROM cutover_auth.kickoff_audit')).n,8);
 console.log('PASS React confirmation, inline denial and success, Moscow midnight, rollback on audit failure');
}
run().catch(e=>{console.error(e.message,e.stack?.split('\n').slice(1,4));process.exitCode=1;}).finally(()=>db.close());
