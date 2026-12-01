import { NextRequest, NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";
import { authenticatedCutoverIdentity, cutoverAuthEnabled, CUTOVER_COOKIE, CUTOVER_HEADERS } from "@/lib/cutover-participant-server";
import { sendTelegramViaAlternateIp, useTelegramAlternateIp } from "@/lib/cutover-telegram-transport";
import { validateTelegramSettings } from "@/lib/cutover-telegram-settings";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const reply=(body:object,status=200)=>NextResponse.json(body,{status,headers:CUTOVER_HEADERS});
function settingsWritesEnabled(){
 return process.env.ENABLE_CUTOVER_TELEGRAM_ADMIN_WRITES==="true";
}
function testSendEnabled(){
 return process.env.ENABLE_CUTOVER_TELEGRAM==="true" ||
  (process.env.DEPLOY_TARGET==="yandex-neon-cutover-preview" && process.env.ENABLE_CUTOVER_TELEGRAM_ADMIN_TEST==="true");
}
async function actor(req:NextRequest) {
 if(!cutoverAuthEnabled()) return null;
 const identity=await authenticatedCutoverIdentity(req.cookies.get(CUTOVER_COOKIE)?.value);
 return identity?.role==="admin"?identity:null;
}
export async function GET(req:NextRequest) {
 try {
  if(!await actor(req))return reply({ok:false},403);
  const sql=neon(process.env.CUTOVER_AUTH_DATABASE_URL!);
  const [settings,participants,history,delivery,testDelivery]=await Promise.all([
   sql`SELECT enabled,group_enabled,personal_enabled,group_chat_id,reminder_minutes,only_missing,template,revision::text,updated_at FROM cutover_auth.telegram_admin_settings WHERE singleton`,
   sql`SELECT p.username,(pref.chat_id IS NOT NULL) AS linked,COALESCE(pref.enabled,false) AS subscribed FROM footy_cutover.profiles p LEFT JOIN cutover_auth.telegram_preferences pref ON pref.user_id=p.id WHERE p.role='user' ORDER BY p.username`,
   sql`SELECT changed_at,actor::text,before_settings,after_settings FROM cutover_auth.telegram_admin_settings_audit ORDER BY id DESC LIMIT 20`,
   sql`SELECT channel,match_id,window_key,state,attempts,sent_at,last_error FROM (SELECT 'group' AS channel,match_id::text,window_key,state,attempts,sent_at,last_error,created_at FROM cutover_auth.telegram_group_reminder_outbox UNION ALL SELECT 'personal' AS channel,match_id::text,window_key,state,attempts,sent_at,last_error,created_at FROM cutover_auth.telegram_reminder_outbox) d ORDER BY created_at DESC LIMIT 100`,
   sql`SELECT requested_at,state,finished_at FROM cutover_auth.telegram_admin_test_send ORDER BY minute_bucket DESC LIMIT 20`
  ]);
  if(!settings[0])return reply({ok:false,error:"settings_unavailable"},503);
  return reply({ok:true,settings:settings[0],participants,history,delivery,test_delivery:testDelivery,test_send_enabled:testSendEnabled(),settings_writes_enabled:settingsWritesEnabled(),transport_enabled:process.env.ENABLE_CUTOVER_TELEGRAM==="true",bot_configured:!!process.env.CUTOVER_TELEGRAM_BOT_TOKEN});
 }catch{return reply({ok:false,error:"unavailable"},503);}
}
export async function POST(req:NextRequest) {
 try {
  if(!settingsWritesEnabled())return reply({ok:false},403);
  const origin=process.env.CUTOVER_AUTH_ORIGIN;
  const allowed=[origin,process.env.DEPLOY_TARGET==="yandex-neon-production-candidate"?"https://www.murashevclub.ru":null].filter(x=>typeof x==="string"&&x.startsWith("https://"));
  if(!origin?.startsWith("https://")||!allowed.includes(req.headers.get("origin")))return reply({ok:false},403);
  const identity=await actor(req);
  if(!identity)return reply({ok:false},403);
  if(Number(req.headers.get("content-length")||0)>8192)return reply({ok:false},413);
  const raw=await req.text();
  if(new TextEncoder().encode(raw).length>8192)return reply({ok:false},413);
  let body:unknown;
  try{body=JSON.parse(raw);}catch{return reply({ok:false,error:"invalid_json"},400);}
  if(body && typeof body==="object" && "action" in body && body.action==="test_group"){
   const input=body as {chat_id?:unknown;revision?:unknown};
   if(typeof input.chat_id!=="string"||!/^-[1-9][0-9]{0,14}$/.test(input.chat_id)||typeof input.revision!=="string"||!/^[1-9][0-9]{0,17}$/.test(input.revision))return reply({ok:false,error:"invalid_target"},400);
   const preview=process.env.DEPLOY_TARGET==="yandex-neon-cutover-preview";
   if(preview&&input.chat_id!=="-5011165096")return reply({ok:false,error:"invalid_preview_target"},403);
   const token=process.env.CUTOVER_TELEGRAM_BOT_TOKEN;
   if(!testSendEnabled()||!token)return reply({ok:false,error:"transport_disabled"},503);
   const sql=neon(process.env.CUTOVER_AUTH_DATABASE_URL!);
   const claimed=await sql`
    INSERT INTO cutover_auth.telegram_admin_test_send(minute_bucket,actor,chat_id)
    SELECT floor(extract(epoch FROM now())/60)::bigint,${identity.userId}::uuid,group_chat_id
    FROM cutover_auth.telegram_admin_settings
    WHERE singleton AND revision=${input.revision}::bigint AND group_chat_id=${input.chat_id}
    ON CONFLICT DO NOTHING RETURNING minute_bucket::text`;
   if(!claimed.length)return reply({ok:false,error:"rate_limit_or_settings_changed"},409);
   const bucket=String(claimed[0].minute_bucket);
   const path="/bot"+token+"/sendMessage";
   const payload=JSON.stringify({chat_id:input.chat_id,text:"Тестовое сообщение клуба из панели администратора. Действий не требуется.",disable_web_page_preview:true});
   try{
    if(useTelegramAlternateIp())await sendTelegramViaAlternateIp(path,payload);
    else {
     const res=await fetch("https://api.telegram.org"+path,{method:"POST",headers:{"Content-Type":"application/json"},body:payload,signal:AbortSignal.timeout(7000)});
     const data=await res.json();
     if(!res.ok||data?.ok!==true||!Number.isSafeInteger(data?.result?.message_id))throw Error("delivery_failed");
    }
   }catch{
    await sql`UPDATE cutover_auth.telegram_admin_test_send SET state='failed',finished_at=now() WHERE minute_bucket=${bucket}::bigint`;
    return reply({ok:false,error:"delivery_unconfirmed"},502);
   }
   await sql`UPDATE cutover_auth.telegram_admin_test_send SET state='sent',finished_at=now() WHERE minute_bucket=${bucket}::bigint`;
   return reply({ok:true});
  }
  const x=validateTelegramSettings(body);
  if(!x||x.personal_enabled)return reply({ok:false,error:"invalid_settings"},400);
  if(process.env.DEPLOY_TARGET==="yandex-neon-cutover-preview" && (x.enabled || x.group_chat_id!=="-5011165096"))return reply({ok:false,error:"preview_restricted"},400);
  const sql=neon(process.env.CUTOVER_AUTH_DATABASE_URL!);
  const result=await sql`
   WITH old AS MATERIALIZED (SELECT * FROM cutover_auth.telegram_admin_settings WHERE singleton AND revision=${x.revision}::bigint FOR UPDATE),
   changed AS (
    UPDATE cutover_auth.telegram_admin_settings s SET enabled=${x.enabled},group_enabled=${x.group_enabled},personal_enabled=${x.personal_enabled},group_chat_id=${x.group_chat_id},
     reminder_minutes=ARRAY(SELECT value::integer FROM jsonb_array_elements_text(${JSON.stringify(x.reminder_minutes)}::jsonb) AS a(value)),
     only_missing=${x.only_missing},template=${x.template},revision=s.revision+1,updated_at=now(),updated_by=${identity.userId}::uuid
    FROM old WHERE s.singleton=old.singleton AND s.revision=old.revision RETURNING s.*
   ), audit AS (
    INSERT INTO cutover_auth.telegram_admin_settings_audit(actor,before_settings,after_settings)
    SELECT ${identity.userId}::uuid,to_jsonb(old),to_jsonb(changed) FROM old CROSS JOIN changed RETURNING id
   )
   SELECT changed.revision::text FROM changed CROSS JOIN audit`;
  return result.length?reply({ok:true,revision:result[0].revision}):reply({ok:false,error:"revision_conflict"},409);
 }catch{return reply({ok:false,error:"unavailable"},503);}
}
