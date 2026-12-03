export const defaultTelegramTemplate = "⚽ Напоминание клуба. Матч «{матч}». Дедлайн: {дедлайн} МСК. Проверь свой прогноз: {сайт}";
export type TelegramSettings = { enabled:boolean; group_enabled:boolean; personal_enabled:boolean; group_chat_id:string; reminder_minutes:number[]; only_missing:boolean; template:string; revision:string };
export function validateTelegramSettings(v:unknown): TelegramSettings | null {
 if (!v || typeof v !== "object") return null;
 const x=v as Record<string,unknown>;
 if (typeof x.enabled!=="boolean" || typeof x.group_enabled!=="boolean" || typeof x.personal_enabled!=="boolean" || typeof x.only_missing!=="boolean" ||
 typeof x.group_chat_id!=="string" || !/^-[1-9][0-9]{0,14}$/.test(x.group_chat_id) ||
 !Array.isArray(x.reminder_minutes) || x.reminder_minutes.length<1 || x.reminder_minutes.length>10 ||
 !x.reminder_minutes.every(n=>typeof n==="number"&&Number.isInteger(n)&&n>=5&&n<=10080&&n%5===0) ||
 new Set(x.reminder_minutes).size!==x.reminder_minutes.length ||
 typeof x.template!=="string" || !x.template.trim() || x.template.length>1000 ||
 typeof x.revision!=="string" || !/^[1-9][0-9]{0,17}$/.test(x.revision) ||
 (x.enabled&&!x.group_enabled&&!x.personal_enabled)) return null;
 return {enabled:x.enabled,group_enabled:x.group_enabled,personal_enabled:x.personal_enabled,only_missing:x.only_missing,group_chat_id:x.group_chat_id,reminder_minutes:[...x.reminder_minutes].sort((a,b)=>b-a),template:x.template.trim(),revision:x.revision};
}
export function renderTelegramTemplate(template:string,match:string,deadline:string) {
 const values:Record<string,string>={"матч":match,"дедлайн":deadline,"сайт":"https://www.murashevclub.ru"};
 return template.replace(/\{(матч|дедлайн|сайт)\}/g,(_,key:string)=>values[key]);
}
export function reminderWindowKey(minutes:number) {
 return minutes===1440?"24h":minutes===180?"3h":minutes===30?"30m":String(minutes)+"m";
}
