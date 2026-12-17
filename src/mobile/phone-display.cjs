'use strict';
const Fullscreen=require('../usage/fullscreen-model.js');
const Series=require('../pace/weekly-series.js');
const Orbit=require('../ui/orbit-model.cjs');
const Duet=require('../providers/duet-credit.cjs');
const NAMES=['Codex','Claude','Gemini'];
const number=v=>Number.isFinite(v)?v:null;
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?new Date(v).toISOString():null;
const amount=v=>v?{value:number(v.value),amount:v.amount==null?null:String(v.amount),unit:String(v.unit||'pp'),label:String(v.label||'')}:null;
// Collector text (states, errors, reasons, limit ids) is replaced here, never copied.
const STATES=['ready','connected','connecting','refreshing','update-ready','paused','offline','error','stale','reset','cached','unavailable','unknown'];
const state=v=>v==null?null:STATES.includes(v)?v:'unknown';
const cycleKey=v=>JSON.stringify([v.provider,v.start,v.end]);
const RESETS={available:'Verified count.',stale:'The last verified count is out of date.',unavailable:'No verified count is reported.',unsupported:'This provider does not support them.',unknown:'The count is unconfirmed.'};
function chart(provider,now,series){
 const v=series,point=p=>({at:number(p.at),used:number(p.used)});
 if(!v.available)return {available:false,provider:provider.name,reason:String(v.reason||'Weekly history unconfirmed')};
 return {available:true,provider:v.provider,start:v.start,end:v.end,now:v.now,...(v.refill?{refill:point(v.refill)}:{}),maxUsed:v.maxUsed,points:v.points.map(point),segments:v.segments.map(s=>s.map(point)),ideal:v.plan?.points.map(point)||[],hasPlan:!!v.plan,latest:v.latest?point(v.latest):null,expected:number(v.expected),gap:number(v.delta),tone:v.tone,stale:v.stale,ended:v.ended,checking:!!v.checking,sourceState:state(v.sourceState),latestConflict:v.latestConflict,missingStart:v.missingStart,firstAt:number(v.firstAt),gaps:v.gaps,decreases:v.decreases,conflicts:v.conflicts,cycle:{key:cycleKey(v),startInferred:!!v.cycle.startInferred,preferences:{timezone:v.cycle.preferences?.timezone||'America/Los_Angeles'}},reason:v.reason||null,retention:{error:!!v.retention?.error}};
}
function allowances(provider,now,series){
 const conflicts=new Set((series.allowanceRecords||[]).filter(r=>r.conflict).map(r=>r.day));
 const v=Series.allowanceDays(series,now),fields=['day','dayStart','start','end','allowance','idealAllowance','allowanceKind','phase','baselineAt','baselineUsed','partial','current','future'];
 return {available:!!v.available,provider:provider.name,reason:v.reason?(v.available?'Saved daily baselines could not be confirmed.':v.reason):null,zone:v.zone,startHour:v.startHour,currentDay:v.currentDay,maximum:number(v.maximum),cycle:v.cycle?{key:cycleKey(v)}:null,days:(v.days||[]).map(d=>({...Object.fromEntries(fields.map(k=>[k,d[k]])),actual:{...Object.fromEntries(['used','status','interpolated','lowerBound','through','from'].map(k=>[k,d.actual[k]])),reason:conflicts.has(d.day)?'Conflicting saved baselines make this day unconfirmed.':d.actual.reason}}))};
}
// The desktop dial model without its raw account and model. Times are epoch ms.
// Each limit keeps its own reset clock; null means no confirmed current reading.
function limit(v){
 return v?{kind:v.kind,remaining:number(v.remaining),reset:number(v.reset),expired:!!v.expired,observedAt:number(v.observedAt)}:null;
}
function orbit(provider,now){
 const v=Orbit.view(provider,now);
 return {name:v.name,status:v.status,observed:number(v.observed),current:!!v.current,ended:!!v.ended,expires:number(v.expires),
  week:number(v.week),today:number(v.today),allocated:number(v.allocated),used:number(v.used),estimated:!!v.estimated,periodEnd:number(v.periodEnd),
  dial:number(v.dial),previous:number(v.previous),session:limit(v.session),fable:limit(v.fable),
  bank:{remaining:number(v.bank.remaining),text:v.bank.text,status:v.bank.status}};
}
// The dashboard already holds only the providers the user selected. An empty
// dashboard keeps the two placeholders that older phone pages expect.
function select(dashboard){
 if(!dashboard.length)return ['Codex','Claude'].map(name=>({name,windows:[],status:'offline'}));
 const seen=new Set();
 return dashboard.filter(p=>NAMES.includes(p?.name)&&!seen.has(p.name)&&seen.add(p.name));
}
function snapshot(dashboard,now=Date.now(),expiresAt=null){
 return {generatedAt:new Date(now).toISOString(),expiresAt:date(expiresAt),providers:select(dashboard).map(p=>{
  const name=p.name,v=Fullscreen.view(p,now),series=Series.view(p,now);
  const duet=name==='Claude'&&Duet.view(p.duet,now);
  // Explicit display allowlist: no raw collector objects, errors, file paths,
  // source configuration, account details, notices, or authentication material.
  return {name,available:!!v.available,historical:!!v.historical,status:['ready','stale','paused','reset','offline','error','cached','unavailable','unknown','connecting'].includes(v.status)?v.status:'unavailable',tone:v.tone,reason:v.available?v.reason:null,headline:String(v.headline),baseline:v.baseline||null,freshness:String(v.freshness||''),observedAt:date(p.collection?.sourceObservedAt||p.observedAt),hero:amount(v.hero),usedToday:amount(v.usedToday),allocation:amount(v.allocation),dailyRate:v.available&&v.dailyRate?{amount:v.dailyRate.amount,unit:v.dailyRate.unit}:null,
   ...(duet?{duet}:{}),
   week:v.week?{remaining:number(v.week.remaining),amount:String(v.week.amount),wakeDays:number(v.week.wakeDays),wakeAmount:v.week.wakeAmount||null,dayHours:number(v.week.dayHours),reset:String(v.week.reset),resetAt:date(Fullscreen.weekly(p)?.resetAt)}:null,
   constraints:v.constraints.map(c=>({label:c.label,slot:c.slot,available:!!c.available,historical:!!c.historical,amount:c.amount,remaining:number(c.remaining),reset:c.reset,wakeAmount:c.wakeAmount||null,exactReset:c.exactReset||null,exhausted:!!c.exhausted})),manualResets:{text:v.manualResets.text,status:v.manualResets.status,remaining:number(v.manualResets.remaining),aria:'Manual weekly resets left: '+v.manualResets.text+'. '+RESETS[v.manualResets.status]},pace:v.available&&v.pace?{title:v.pace.title,detail:v.pace.detail,target:v.pace.target?{amount:v.pace.target.amount,unit:v.pace.target.unit}:null}:null,chart:chart(p,now,series),allowances:allowances(p,now,series),orbit:orbit(p,now)};
 })};
}
module.exports={snapshot};
