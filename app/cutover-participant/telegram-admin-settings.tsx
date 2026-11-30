"use client";
import {useEffect,useState} from "react";
import {renderTelegramTemplate,validateTelegramSettings} from "@/lib/cutover-telegram-settings";
import type {TelegramSettings} from "@/lib/cutover-telegram-settings";
type Participant={username:string;linked:boolean;subscribed:boolean};
type Audit={changed_at:string;actor:string;before_settings:TelegramSettings;after_settings:TelegramSettings};
type Delivery={channel:string;match_id:string;window_key:string;state:string;attempts:number;sent_at:string|null;last_error:string|null};
export default function TelegramAdminSettings({canWrite}:{canWrite:boolean}){
 const [settings,setSettings]=useState<TelegramSettings|null>(null);
 const [minutes,setMinutes]=useState("");
 const [participants,setParticipants]=useState<Participant[]>([]);
 const [history,setHistory]=useState<Audit[]>([]);
 const [delivery,setDelivery]=useState<Delivery[]>([]);
 const [transport,setTransport]=useState(false);
 const [bot,setBot]=useState(false);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState("");
 const [error,setError]=useState("");
 async function refresh(){
  setBusy(true);setError("");setNotice("");
  try{
   const r=await fetch("/api/cutover/admin/telegram-settings",{cache:"no-store"});
   if(!r.ok)throw Error();
   const data=await r.json();const x=validateTelegramSettings(data.settings);
   if(!x)throw Error();
   setSettings(x);setMinutes(x.reminder_minutes.join(", "));
   setParticipants(data.participants??[]);setHistory(data.history??[]);setDelivery(data.delivery??[]);
   setTransport(data.transport_enabled===true);setBot(data.bot_configured===true);
  }catch{setError("Настройки недоступны. Проверьте конфигурацию и миграцию БД.");}
  finally{setBusy(false);}
 }
 useEffect(()=>{void refresh();},[]);
 async function save(){
  if(!settings||!canWrite||busy)return;
  const x=validateTelegramSettings({...settings,reminder_minutes:minutes.split(",").map(v=>Number(v.trim()))});
  if(!x){setError("Проверьте параметры: 1–10 разных интервалов, кратных 5 минутам (5–10080), ID группы и текст.");return;}
  if(x.enabled&&!window.confirm("Сохранить настройки с включённой автоматической рассылкой?"))return;
  setBusy(true);setError("");setNotice("");
  try{
   const r=await fetch("/api/cutover/admin/telegram-settings",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(x)});
   if(r.status===409){setError("Настройки уже изменены. Обновите форму.");return;}
   if(!r.ok)throw Error();
   const data=await r.json();setSettings({...x,revision:String(data.revision)});setMinutes(x.reminder_minutes.join(", "));setNotice("Настройки сохранены.");
  }catch{setError("Не удалось сохранить настройки.");}finally{setBusy(false);}
 }
 async function testGroup(){
  if(!settings||!canWrite||busy||!transport||!bot)return;
  if(!window.confirm("Отправить одно тестовое сообщение в сохранённую группу "+settings.group_chat_id+"?"))return;
  setBusy(true);setError("");setNotice("");
  try{
   const r=await fetch("/api/cutover/admin/telegram-settings",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"test_group",chat_id:settings.group_chat_id,revision:settings.revision})});
   if(r.status===409){setError("Лимит отправки или изменены настройки. Проверьте журнал и сохранённый ID группы.");return;}
   if(!r.ok)throw Error();
   setNotice("Telegram подтвердил отправку тестового сообщения.");
  }catch{setError("Отправка не подтверждена. Проверьте группу и журнал перед повторной попыткой.");}finally{setBusy(false);}
 }
 const stamp=(v:string|null)=>v?new Date(v).toLocaleString("ru-RU",{timeZone:"Europe/Moscow"}):"—";
 return <section style={{border:"1px solid #aeb8bf",borderRadius:8,padding:12,margin:"16px 0"}}>
  <h3>Telegram</h3>
  <p>@MurashevClubBot · Бот: {bot?"настроен":"не настроен"} · Транспорт: {transport?"доступен":"выключен"}</p>
  <button type="button" disabled={busy} onClick={()=>void refresh()}>Обновить</button>
  {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  {settings&&<>
   <fieldset disabled={!canWrite||busy} style={{border:0,padding:0,margin:"12px 0",display:"grid",gap:10}}>
    <label><input type="checkbox" checked={settings.enabled} onChange={e=>setSettings({...settings,enabled:e.target.checked})}/> Автоматическая рассылка</label>
    <label><input type="checkbox" checked={settings.group_enabled} onChange={e=>setSettings({...settings,group_enabled:e.target.checked})}/> Группа клуба</label>
    <label><input type="checkbox" checked={settings.personal_enabled} onChange={e=>setSettings({...settings,personal_enabled:e.target.checked})}/> Личные сообщения (только подписавшимся)</label>
    <label>ID группы <input value={settings.group_chat_id} onChange={e=>setSettings({...settings,group_chat_id:e.target.value})}/></label>
    <label>Интервалы до дедлайна, минуты через запятую <input value={minutes} onChange={e=>setMinutes(e.target.value)}/></label>
    <small>Например: 1440, 180, 30 — сутки, 3 часа и 30 минут. Шаг 5 минут.</small>
    <label><input type="checkbox" checked={settings.only_missing} onChange={e=>setSettings({...settings,only_missing:e.target.checked})}/> Только при отсутствии прогнозов</label>
    <label>Шаблон сообщения <textarea rows={4} maxLength={1000} value={settings.template} onChange={e=>setSettings({...settings,template:e.target.value})}/></label>
    <small>Подстановки: {"{матч}, {дедлайн}, {сайт}"}.</small>
    <div style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere",border:"1px solid #aeb8bf",borderRadius:6,padding:10}}>{renderTelegramTemplate(settings.template,"Команда А — Команда Б","02.12, 19:45")}</div>
    <button type="button" disabled={busy||!canWrite} onClick={()=>void save()}>Сохранить настройки</button>
   </fieldset>
   <button type="button" disabled={busy||!canWrite||!transport||!bot} onClick={()=>void testGroup()}>Отправить тестовое сообщение в группу</button>
   <p><small>Используется сохранённый ID группы. Автоматическую рассылку включать не нужно. Транспорт должен быть доступен.</small></p>
   {!canWrite&&<p>Режим просмотра. Изменения отключены в окружении.</p>}
   <details><summary>Участники ({participants.length})</summary><ul>{participants.map(p=><li key={p.username}>{p.username}: {p.linked?"привязан":"не привязан"} · {p.subscribed?"подписан":"не подписан"}</li>)}</ul></details>
   <details><summary>История настроек ({history.length})</summary>{history.map((h,i)=><div key={i}><strong>{stamp(h.changed_at)}</strong><p>Рассылка: {h.before_settings.enabled?"вкл.":"выкл."} → {h.after_settings.enabled?"вкл.":"выкл."}; интервалы: {h.after_settings.reminder_minutes.join(", ")}</p></div>)}</details>
   <details><summary>Журнал доставки ({delivery.length})</summary><div style={{overflowX:"auto"}}><table className="table"><thead><tr><th>Канал</th><th>Матч</th><th>Интервал</th><th>Статус</th><th>Попытки</th><th>Отправлено (МСК)</th></tr></thead><tbody>{delivery.map((d,i)=><tr key={i}><td>{d.channel}</td><td>{d.match_id}</td><td>{d.window_key}</td><td>{d.state}{d.last_error?" · "+d.last_error:""}</td><td>{d.attempts}</td><td>{stamp(d.sent_at)}</td></tr>)}</tbody></table></div></details>
  </>}
 </section>;
}
