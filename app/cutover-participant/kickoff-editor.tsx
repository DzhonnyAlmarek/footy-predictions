"use client";

import { useState, type FormEvent } from "react";

type Fixture = {
  id: string; kickoff_version: string; status: string;
  kickoff_at: string | null; deadline_at: string | null;
  pending_kickoff_date?: string | null; home_team: string; away_team: string;
};
type Saved = { match_id: string; kickoff_at: string; deadline_at: string; version: string };
type Props = {
  match: Fixture; busy: boolean; setBusy: (busy: boolean) => void;
  onSaved: (result: Saved) => Promise<void>;
};

function moscow(iso: string) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).format(new Date(iso));
}

const reasons: Record<string,string> = {
  invalid_schedule: "Проверьте дату и время по Москве.",
  before_deadline: "Начало не может быть раньше открытого дедлайна. Срок приёма прогнозов не изменён.",
  scored_future: "Матч с результатом или начислениями нельзя перенести в будущее.",
  confirm_history: "Подтвердите историческую корректировку.",
  cannot_assign: "Нельзя назначить время. Проверьте статус матча и выберите будущую дату.",
  missing: "Матч не найден или недоступен для корректировки.",
  unchanged: "Указано прежнее время. Изменений нет.",
  constraint_conflict: "Дата противоречит ограничениям календаря. Изменение отменено.",
  stale: "Матч уже изменён. Обновите календарь и проверьте новое время."
};

export default function KickoffEditor({ match: m, busy, setBusy, onSaved }: Props) {
  const [draft,setDraft] = useState<{value:string; version:string} | null>(null);
  const [notice,setNotice] = useState<{error:boolean; text:string} | null>(null);
  const [confirm,setConfirm] = useState(false);
  const [requireHistory,setRequireHistory] = useState(false);
  const initial = !m.kickoff_at;
  const cutoff = m.deadline_at ?? m.kickoff_at;
  const label = m.home_team + " — " + m.away_team;
  const newTime = new Date((draft?.value ?? "") + ":00+03:00");
  const closesNow = cutoff && Date.parse(cutoff) > Date.now() && newTime.getTime() <= Date.now();
  const history = !initial && (requireHistory || m.status === "finished" ||
    Date.parse(m.kickoff_at!) <= Date.now() || Date.parse(cutoff!) <= Date.now() ||
    newTime.getTime() <= Date.now());
  const fail = (text:string) => setNotice({error:true,text});

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!draft || busy) return;
    if (draft.version !== m.kickoff_version) return fail(reasons.stale);
    if (!Number.isFinite(newTime.getTime()) || moscow(newTime.toISOString()).replace(" ","T") !== draft.value)
      return fail(reasons.invalid_schedule);
    if (initial && newTime.getTime() <= Date.now()) return fail(reasons.cannot_assign);
    if (history && !confirm) return fail(reasons.confirm_history);
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch("/api/cutover/admin", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body: JSON.stringify({action:initial ? "assign_kickoff" : "correct_kickoff",
          match_id:m.id, version:draft.version, kickoff_at:newTime.toISOString(),
          confirm_history:history && confirm})
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || result?.ok !== true || result.match_id !== m.id ||
          Date.parse(result.kickoff_at) !== newTime.getTime() || !Number.isFinite(Date.parse(result.deadline_at))) {
        if (result?.error === "confirm_history") setRequireHistory(true);
        return fail(response.status === 403 ? "Проверьте вход администратора и адрес сайта." :
          response.status === 404 ? "Редактирование недоступно." :
          reasons[result?.error] ?? "Сохранение не подтверждено. Обновите календарь перед повтором.");
      }
      setDraft(null);
      const text = "Сохранено. Начало " + moscow(result.kickoff_at) + " МСК. " +
        "Дедлайн — " + moscow(result.deadline_at) + " МСК." +
        (result.review_count > 0 ? " Проверьте прогнозы, поданные или изменённые с начала матча. Количество — " + result.review_count + "." : "");
      setNotice({error:false,text});
      try { await onSaved(result); }
      catch { fail(text + " Не удалось обновить календарь. Перезагрузите страницу."); }
    } catch { fail("Нет подтверждения от сервера. Обновите календарь перед повтором."); }
    finally { setBusy(false); }
  }

  return <div style={{maxWidth:420}}>
    {draft ? <form onSubmit={save} style={{display:"grid",gap:8}}>
      <label>Начало (МСК) <input aria-label={"Новое время: "+label} type="datetime-local"
        value={draft.value} disabled={busy} required onChange={e=>{
          setDraft({...draft,value:e.target.value}); setConfirm(false); setNotice(null);
        }}/></label>
      <small>{closesNow ? "Приём прогнозов закроется сразу. Новый дедлайн — "+moscow(newTime.toISOString())+" МСК." :
        cutoff ? "Дедлайн сохранится: "+moscow(cutoff)+" МСК." :
        "Первое назначение времени также установит дедлайн."}</small>
      {history && <label>
        <input type="checkbox" style={{width:16,height:16,minWidth:16,minHeight:16,padding:0,verticalAlign:"middle"}} checked={confirm} disabled={busy}
          onChange={e=>setConfirm(e.target.checked)}/> Подтверждаю историческую корректировку матча «{label}».
        Прогнозы, результат и очки сохранятся. Приём не откроется повторно.
        Возможные опоздания отмечаются в журнале для ручной проверки.
        {cutoff && Date.parse(cutoff) <= Date.now() && newTime.getTime() < Date.parse(cutoff) &&
          " Исторический дедлайн останется позже исправленного начала."}
      </label>}
      <div style={{display:"flex",gap:8}}>
        <button type="submit" disabled={busy || (history && !confirm)}>Сохранить</button>
        <button type="button" disabled={busy} onClick={()=>{setDraft(null);setNotice(null);}}>Отмена</button>
      </div>
    </form> : <button type="button" disabled={busy} onClick={()=>{
      setDraft({value:m.kickoff_at ? moscow(m.kickoff_at).replace(" ","T") : "",version:m.kickoff_version});
      setNotice(null); setConfirm(false); setRequireHistory(false);
    }}>{initial ? "Назначить время" : "Изменить время"}</button>}
    {notice && <div role={notice.error?"alert":"status"} style={{marginTop:6,fontWeight:600,
      color:notice.error?"#a12121":"#166240"}}>{notice.text}</div>}
  </div>;
}
