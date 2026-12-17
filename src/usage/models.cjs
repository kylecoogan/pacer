const F=require('./format.cjs');
const Manual=require('./manual-resets.js');
const FRESH_MS=15*60000;
const validDate=v=>typeof v==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(v)&&Number.isFinite(Date.parse(v));
function currentConstraint(w,receipt,now){
 const pace=w.latest?w:w.pace;
 const captured=pace?pace.latest?.observedAt:receipt,reset=w.latest?.resetAt??w.resetAt;
 const age=now-Date.parse(captured);
 return Number.isFinite(w.remaining)&&validDate(reset)&&now<Date.parse(reset)
  &&validDate(captured)&&age>=0&&age<=FRESH_MS&&!w.stale&&!pace?.stale&&pace?.state!=='reset';
}
function off(name,status,reason){return {name,status,reason,daily:null,usedToday:null,allocation:null,dailyPeriodEnd:null,resetAt:null,wakePreferences:null,weeklyRemaining:null,sessionRemaining:null,sessionResetAt:null,observedAt:null,tooltip:reason};}
function normalizeUsage(name,raw,now=Date.now()){
 if(!raw||typeof raw!=='object')return off(name,'offline','Start the existing '+name+' Pacer to see its saved daily budget.');
 if(raw.paused)return off(name,'paused','The existing '+name+' collector is paused.');
 if(raw.error||raw.allowanceError)return off(name,'unavailable',String(raw.error||raw.allowanceError));
 let w,at,b,reset,session,others=[];
 if(name==='Codex'){
  w=(raw.pace||[]).filter(w=>w.latest?.limitId==='codex'&&Date.parse(w.latest.resetAt)-Date.parse(w.latest.startAt)>=6*86400000).sort((a,b)=>Date.parse(b.latest.resetAt)-Date.parse(b.latest.startAt)-(Date.parse(a.latest.resetAt)-Date.parse(a.latest.startAt)))[0];
  at=w?.latest?.observedAt;reset=w?.latest?.resetAt;b=w?.budget;
  others=(raw.pace||[]).filter(p=>p!==w&&p.latest&&Date.parse(p.latest.resetAt)-Date.parse(p.latest.startAt)<6*86400000&&currentConstraint(p,at,now)).map(p=>({label:'Short-window quota',remaining:p.remaining,resetAt:p.latest.resetAt}));
 }else{
  if(!raw.access?.numeric)return off(name,raw.access?.status||'unavailable',raw.access?.reason||'The official usage screen has not supplied a valid quota reading.');
  w=(raw.windows||[]).find(w=>w.slot==='seven_day'&&w.numeric);at=raw.source?.lastReceivedAt;reset=w?.resetAt;b=w?.budget;
  const constraints=(raw.windows||[]).filter(w=>w.numeric===true&&(w.slot==='five_hour'||name==='Claude'&&w.slot==='seven_day_fable')&&currentConstraint(w,at,now));
  session=constraints.find(w=>w.slot==='five_hour');
  others=constraints.map(w=>({label:w.slot==='five_hour'?'Five-hour session':'Fable weekly budget',remaining:w.remaining,resetAt:w.resetAt}));
 }
 if(!w||!validDate(at)||!validDate(reset))return off(name,'unavailable','A verified weekly window and source timestamp are required.');
 const age=now-Date.parse(at);if(age<0)return off(name,'unavailable','Source time is in the future.');
 if(age>FRESH_MS||w.stale)return off(name,'stale','Last successful quota reading is older than 15 minutes.');
 if(now>=Date.parse(reset)||w.state==='reset')return off(name,'reset','The recorded weekly window has ended. Waiting for the existing collector.');
 const dailyPeriodEnd=validDate(b?.periodEnd)?b.periodEnd:null,dayEnded=dailyPeriodEnd!==null&&now>=Date.parse(dailyPeriodEnd);
 const daily=!dayEnded&&b?.status==='budget'&&typeof b.today==='number'&&Number.isFinite(b.today)?b.today:null;
 const status=daily!==null?'ready':dayEnded?'unknown':b?.status||'unavailable';
 const allocation=daily!==null&&typeof b.allocation==='number'&&Number.isFinite(b.allocation)&&b.allocation>=0?b.allocation:null;
 const candidate=allocation!==null&&typeof b.usedToday==='number'&&Number.isFinite(b.usedToday)&&b.usedToday>=0?b.usedToday:null;
 const usedToday=candidate!==null&&Math.abs(allocation-candidate-daily)<=1e-7*Math.max(1,allocation,candidate,Math.abs(daily))?candidate:null;
 const schedule=(name==='Codex'?w.activePreferences:w.pace?.activePreferences)||raw.settings,wakePreferences=schedule?{timezone:schedule.timezone,startHour:schedule.startHour,endHour:schedule.endHour}:null;
 const result={name,status,reason:daily!==null?'Saved daily allocation minus actual observed use.':dayEnded?'The daily budget period ended. Waiting for the new morning baseline.':b?.reason||'Daily baseline unavailable.',daily,usedToday,dailyPeriodEnd,resetAt:reset,wakePreferences,weeklyRemaining:Number.isFinite(w.remaining)?w.remaining:null,sessionRemaining:session?.remaining??null,sessionResetAt:session?.resetAt??null,observedAt:at,allocation,basis:b?.basis||null,others};
 const stamp=value=>{
  if(!validDate(value))return 'Unconfirmed';
  const date=new Date(value);
  try{return date.toLocaleString('en-US',{timeZone:wakePreferences?.timezone||'America/Los_Angeles',timeZoneName:'short'});}
  catch{return date.toUTCString();}
 };
 result.tooltip=[
  b?.weekdayPlanning?'Weekday plan: Your chosen weekday shares are normalized within the actual weekly reset horizon. The original morning baseline and observed used amount are preserved.':'',
  daily!==null?'Daily remaining: '+daily.toFixed(2)+' percentage points of the total weekly budget.':result.reason,
  usedToday!==null?'Used today: '+F.used(usedToday)+' pp consumed since the saved morning baseline.':'Used today unavailable: a consistent saved daily baseline and used amount are required.',
  allocation!==null?'Fixed daily budget: '+allocation.toFixed(2)+' percentage points.':'',
  'Weekly remaining: '+w.remaining+'%. Weekly reset: '+stamp(reset)+'.',
  b?.basis?'Baseline: '+b.basis+(validDate(b.allocationAt)?' at '+stamp(b.allocationAt):'')+'. Restarting or elapsed time grants nothing new.':'',
  ...others.map(o=>o.label+': '+o.remaining+'% remaining; reset '+stamp(o.resetAt)+'.'),
  'Last successful source read: '+stamp(at)+'.',
  name==='Claude'?'Official UI display is rounded; provider fetch time and Desktop propagation delay are unavailable.':''
 ].filter(Boolean).join('\n');
 return result;
}
function normalize(name,raw,now=Date.now()){const result=normalizeUsage(name,raw,now);result.manualResets=Manual.fromSource(name,raw);result.tooltip+='\n'+Manual.current(result.manualResets,now).aria;return result;}
module.exports={normalize,off,FRESH_MS};
