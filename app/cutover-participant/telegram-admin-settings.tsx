"use client";
import {useEffect,useState} from "react";
import {renderTelegramTemplate,validateTelegramSettings} from "@/lib/cutover-telegram-settings";
import type {TelegramSettings} from "@/lib/cutover-telegram-settings";
type Participant={username:string;linked:boolean;subscribed:boolean};
type Audit={changed_at:string;actor:string;before_settings:TelegramSettings;after_settings:TelegramSettings};
type Delivery={channel:string;match_id:string;window_key:string;state:string;attempts:number;sent_at:string|null;last_error:string|null};
export default function TelegramAdminSettings(){
 const [settings,setSettings]=useState<TelegramSettings|null>(null);
 const [canWrite,setCanWrite]=useState(false);
 const [minutes,setMinutes]=useState<number[]>([]);
 const [newHours,setNewHours]=useState(2);
 const [newMinutes,setNewMinutes]=useState(0);
 const [participants,setParticipants]=useState<Participant[]>([]);
 const [history,setHistory]=useState<Audit[]>([]);
 const [delivery,setDelivery]=useState<Delivery[]>([]);
 const [transport,setTransport]=useState(false);
 const [testEnabled,setTestEnabled]=useState(false);
 const [testHistory,setTestHistory]=useState<{requested_at:string;state:string;finished_at:string|null}[]>([]);
 const [bot,setBot]=useState(false);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState("");
 const [error,setError]=useState("");
 const [feedbackTarget,setFeedbackTarget]=useState<"load"|"save"|"test">("load");
 async function refresh(){
  setFeedbackTarget("load");
  setBusy(true);setError("");setNotice("");
  try{
   const r=await fetch("/api/cutover/admin/telegram-settings",{cache:"no-store"});
   if(!r.ok)throw Error();
   const data=await r.json();const x=validateTelegramSettings(data.settings);
   if(!x)throw Error();
   setSettings(x);setMinutes(x.reminder_minutes);
   setParticipants(data.participants??[]);setHistory(data.history??[]);setDelivery(data.delivery??[]);
   setCanWrite(data.settings_writes_enabled===true);setTransport(data.transport_enabled===true);setTestEnabled(data.test_send_enabled===true);setTestHistory(data.test_delivery??[]);setBot(data.bot_configured===true);
  }catch{setError("Настройки недоступны. Проверьте конфигурацию и миграцию БД.");}
  finally{setBusy(false);}
 }
 useEffect(()=>{void refresh();},[]);
 async function save(){
  if(!settings||!canWrite||busy)return;
  setFeedbackTarget("save");setNotice("");
  const x=validateTelegramSettings({...settings,reminder_minutes:minutes});
  if(!x){setError("Проверьте параметры: 1–10 разных интервалов, кратных 5 минутам (5–10080), ID группы и текст.");return;}
  if(x.enabled&&!window.confirm("Сохранить настройки с включённой автоматической рассылкой?"))return;
  setBusy(true);setError("");setNotice("");
  try{
   const r=await fetch("/api/cutover/admin/telegram-settings",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(x)});
   if(r.status===409){setError("Настройки уже изменены. Обновите форму.");return;}
   if(!r.ok)throw Error();
   const data=await r.json();setSettings({...x,revision:String(data.revision)});setMinutes(x.reminder_minutes);setNotice("Настройки сохранены.");
  }catch(e){setError(e instanceof TypeError?"Нет соединения с сервером. Проверь доступ к сайту и повтори сохранение.":"Не удалось сохранить настройки.");}finally{setBusy(false);}
 }
 async function testGroup(){
  if(!settings||!canWrite||busy||!testEnabled||!bot)return;
  if(!window.confirm("Отправить одно тестовое сообщение в сохранённую группу "+settings.group_chat_id+"?"))return;
  setFeedbackTarget("test");setBusy(true);setError("");setNotice("");
  try{
   const r=await fetch("/api/cutover/admin/telegram-settings",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"test_group",chat_id:settings.group_chat_id,revision:settings.revision})});
   if(r.status===409){setError("Лимит отправки или изменены настройки. Проверьте журнал и сохранённый ID группы.");return;}
   if(!r.ok)throw Error();
   setNotice("Telegram подтвердил отправку тестового сообщения.");
  }catch{setError("Отправка не подтверждена. Проверьте группу и журнал перед повторной попыткой.");}finally{setBusy(false);}
 }
 const stamp=(v:string|null)=>v?new Date(v).toLocaleString("ru-RU",{timeZone:"Europe/Moscow"}):"—";
 const duration=(n:number)=>[Math.floor(n/60)?Math.floor(n/60)+" ч":"",n%60?n%60+" мин":""].filter(Boolean).join(" ");
 const addInterval=()=>{setFeedbackTarget("save");setNotice("");const n=newHours*60+newMinutes;if(!Number.isInteger(n)||n<5||n>10080||n%5||minutes.includes(n)||minutes.length>=10){setError("Укажи новый интервал от 5 минут до 7 суток, с шагом 5 минут.");return;}setMinutes([...minutes,n].sort((a,b)=>b-a));setError("");};
 return <details className="telegram-admin" open>
  <summary>Telegram — управление уведомлениями</summary>
  <p>@MurashevClubBot · Бот: {bot?"настроен":"не настроен"} · Транспорт: {transport?"доступен":"выключен"}</p>
  <button type="button" disabled={busy} onClick={()=>void refresh()}>Обновить</button>
  {feedbackTarget==="load"&&error&&<p role="alert" style={{color:"#a12d28",fontWeight:700}}>{error}</p>}
  {settings&&<>
   <fieldset disabled={!canWrite||busy} className="tg-settings-fields">
    <label className="tg-switch"><input role="switch" type="checkbox" checked={settings.enabled} onChange={e=>setSettings({...settings,enabled:e.target.checked})}/> Автоматическая рассылка</label>
    <label className="tg-switch"><input role="switch" type="checkbox" checked={settings.group_enabled} onChange={e=>setSettings({...settings,group_enabled:e.target.checked})}/> Группа клуба</label>
    <label className="tg-switch"><input role="switch" type="checkbox" checked={settings.personal_enabled} onChange={e=>setSettings({...settings,personal_enabled:e.target.checked})}/> Личные сообщения (только подписавшимся)</label>
    <details className="tg-group"><summary>{settings.group_chat_id==="-5011165096"?"Клуб им. Мурашева А. Н.":"Настроенная группа Telegram"}</summary><label>ID группы <input value={settings.group_chat_id} onChange={e=>setSettings({...settings,group_chat_id:e.target.value})}/></label></details>
    <div className="tg-intervals"><h4>За сколько напоминать до дедлайна</h4>
    <div className="tg-chips">{minutes.map(n=><span key={n}>{duration(n)} <button type="button" aria-label={"Удалить "+duration(n)} disabled={minutes.length<=1} onClick={()=>setMinutes(minutes.filter(v=>v!==n))}>×</button></span>)}</div>
    <div className="tg-add"><label>Часы <input type="number" min={0} max={168} step={1} value={newHours} onChange={e=>setNewHours(Number(e.target.value))}/></label><label>Минуты <input type="number" min={0} max={55} step={5} value={newMinutes} onChange={e=>setNewMinutes(Number(e.target.value))}/></label><button type="button" onClick={addInterval} disabled={minutes.length>=10}>Добавить</button></div><small>До 10 разных интервалов, шаг 5 минут.</small></div>
    <label className="tg-switch"><input role="switch" type="checkbox" checked={settings.only_missing} onChange={e=>setSettings({...settings,only_missing:e.target.checked})}/> Только при отсутствии прогнозов</label>
    <label className="tg-template">Шаблон сообщения <textarea rows={4} maxLength={1000} value={settings.template} onChange={e=>setSettings({...settings,template:e.target.value})}/></label>
    <small>Подстановки: {"{матч}, {дедлайн}, {сайт}"}.</small>
    <div className="tg-message-preview">{renderTelegramTemplate(settings.template,"Команда А — Команда Б","02.12, 19:45")}</div>
    <div style={{gridColumn:"1/-1",display:"flex",alignItems:"center",flexWrap:"wrap",gap:12}}>
     <button type="button" disabled={busy||!canWrite} onClick={()=>void save()}>Сохранить настройки</button>
     {feedbackTarget==="save"&&(error||notice)&&<div role={error?"alert":"status"} style={{padding:"9px 12px",borderRadius:8,border:"1px solid "+(error?"#e7b6b3":"#b9daca"),background:error?"#fff1f0":"#eaf6ee",color:error?"#a12d28":"#176344",fontWeight:750,overflowWrap:"anywhere",maxWidth:"100%"}}>{error?"✕ ":"✓ "}{error||notice}</div>}
    </div>
   </fieldset>
   <button type="button" disabled={busy||!canWrite||!testEnabled||!bot} onClick={()=>void testGroup()}>Отправить тестовое сообщение в группу</button>
   {feedbackTarget==="test"&&(error||notice)&&<p role={error?"alert":"status"} style={{color:error?"#a12d28":"#176344",fontWeight:750}}>{error||notice}</p>}
   <p><small>Используется сохранённый ID группы. Автоматическую рассылку включать не нужно. Ручная отправка: {testEnabled?"разрешена":"выключена"}.</small></p>
   {!canWrite&&<p>Режим просмотра. Изменения отключены в окружении.</p>}
   <details><summary>Участники ({participants.length})</summary><ul>{participants.map(p=><li key={p.username}>{p.username}: {p.linked?"привязан":"не привязан"} · {p.subscribed?"подписан":"не подписан"}</li>)}</ul></details>
   <details><summary>История настроек ({history.length})</summary>{history.map((h,i)=><div key={i}><strong>{stamp(h.changed_at)}</strong><p>Рассылка: {h.before_settings.enabled?"вкл.":"выкл."} → {h.after_settings.enabled?"вкл.":"выкл."}; интервалы: {h.after_settings.reminder_minutes.join(", ")}</p></div>)}</details>
   <details><summary>Тестовые отправки ({testHistory.length})</summary><ul>{testHistory.map(t=><li key={t.requested_at}>{stamp(t.requested_at)} — {t.state==="sent"?"Отправлено":t.state==="failed"?"Доставка не подтверждена":"Обрабатывается"}</li>)}</ul></details>
   <details><summary>Журнал доставки ({delivery.length})</summary><div style={{overflowX:"auto"}}><table className="table"><thead><tr><th>Канал</th><th>Матч</th><th>Интервал</th><th>Статус</th><th>Попытки</th><th>Отправлено (МСК)</th></tr></thead><tbody>{delivery.map((d,i)=><tr key={i}><td>{d.channel==="group"?"Группа":"Личное"}</td><td>{d.match_id}</td><td>{d.window_key}</td><td>{({queued:"В очереди",claimed:"Обрабатывается",sent:"Отправлено",cancelled:"Отменено",failed:"Ошибка"} as Record<string,string>)[d.state]??d.state}{d.last_error?" · Ошибка доставки":""}</td><td>{d.attempts}</td><td>{stamp(d.sent_at)}</td></tr>)}</tbody></table></div></details>
  </>}
 </details>;
}
