"use client";
import {useEffect,useMemo,useState} from "react";
type Coverage={match_id:string;tour_name:string;tour_no:number;home_team:string;away_team:string;deadline:string;status:string;username:string;saved:boolean;open:boolean};
export default function PredictionControl(){
  const [rows,setRows]=useState<Coverage[]>([]);
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(true);
  async function refresh(){
    setLoading(true);
    try {
      const r=await fetch("/api/cutover/admin/prediction-control",{cache:"no-store"});
      if(!r.ok)throw Error("unavailable");
      const data=await r.json();
      setRows(Array.isArray(data.rows)?data.rows:[]);
      setError("");
    }catch{setError("Не удалось загрузить контроль прогнозов.");}
    finally{setLoading(false);}
  }
  useEffect(()=>{void refresh();},[]);
  const users=useMemo(()=>[...new Set(rows.map(r=>r.username))].sort((a,b)=>a.localeCompare(b,"ru")),[rows]);
  const matches=useMemo(()=>[...new Map(rows.map(r=>[r.match_id,r])).values()],[rows]);
  const gaps=rows.filter(r=>!r.saved).length;
  return <section style={{margin:"16px 0",padding:12,border:"1px solid #aeb8bf",borderRadius:8}}>
    <h3>Контроль прогнозов</h3>
    <p>Проверено записей: {rows.length-gaps} из {rows.length}. Пропусков: {gaps}. Показывается только факт сохранения, не счёт.</p>
    <button type="button" onClick={()=>void refresh()} disabled={loading}>{loading?"Обновление…":"Обновить контроль"}</button>
    {error && <p role="alert">{error}</p>}
    <div style={{overflowX:"auto",marginTop:10}}>
      <table className="table currentTable">
        <thead><tr><th>Тур / матч</th><th>Дедлайн (МСК)</th>{users.map(u=><th key={u}>{u}</th>)}</tr></thead>
        <tbody>{matches.map(m=><tr key={m.match_id}>
          <td>{m.tour_name}: {m.home_team} — {m.away_team}</td>
          <td>{new Intl.DateTimeFormat("ru-RU",{timeZone:"Europe/Moscow",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}).format(new Date(m.deadline))}</td>
          {users.map(u=>{const r=rows.find(x=>x.match_id===m.match_id&&x.username===u);return <td key={u} title={r?.saved?"Прогноз сохранён":r?.open?"Прогноз не сохранён, ещё можно заполнить":"Прогноз отсутствует, дедлайн прошёл"} style={{textAlign:"center",fontWeight:700,color:r?.saved?"#157247":"#a12d28"}}>{r?.saved?"✓":"✕"}</td>})}
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}
