'use strict';
const Full=require('../usage/fullscreen-model.js');
const Duet=require('../providers/duet-credit.cjs');
const State=require('../usage/dashboard-state.js');
const History=require('../usage/reading-history.js');
const Series=require('../pace/weekly-series.js');
const asTime=value=>Number.isFinite(Date.parse(value))?Date.parse(value):null;
const finite=value=>Number.isFinite(value)?value:null;
const validRemaining=w=>w?.numeric===true && Number.isFinite(w.remaining) && w.remaining>=0 && w.remaining<=100;
const HOUR=3600000;
const percent=value=>Number.isFinite(value)?Number(value.toFixed(2))+'%':'—';
function duration(ms){
 if(!Number.isFinite(ms))return 'Time unknown';
 if(ms<=0)return 'Due now';
 if(ms<60000)return 'Under 1 min';
 const minutes=Math.ceil(ms/60000),days=Math.floor(minutes/1440),hours=Math.floor(minutes%1440/60),mins=minutes%60;
 if(days)return days+'d'+(hours?' '+hours+'h':'');
 return [hours?hours+'h':'',mins?mins+'m':''].filter(Boolean).join(' ');
}
function stamp(ms,zone,options={month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}){
 if(!Number.isFinite(ms))return 'Time unknown';
 return new Date(ms).toLocaleString(undefined,{...options,timeZone:zone||undefined});
}
function shortWindow(name,w){
 if(name==='Codex')return w.limitId==='codex'&&Date.parse(w.resetAt)-Date.parse(w.startAt)===5*HOUR;
 return w.slot==='five_hour';
}
function limit(w,kind,now){
 if(!w)return null;
 const reset=asTime(w.resetAt),expired=reset!=null&&reset<=now;
 const observedAt=asTime(w.observedAt),age=observedAt===null?null:now-observedAt;
 return {kind,reset,expired,observedAt,remaining:reset!==null&&!expired&&age!==null&&age>=0&&age<=Series.FRESH&&validRemaining(w)?w.remaining:null};
}
function view(raw,now=Date.now()){
 const p=State.current(raw,now),m=Full.view(raw,now),w=Series.windowFor(p);
 const weekly=History.weeklyBoundary(raw),expires=finite(weekly);
 const ended=expires!==null&&expires<=now;
 const observed=asTime(raw.collection?.sourceObservedAt??w?.observedAt??raw.observedAt);
 const age=observed===null?null:now-observed;
 const signin=raw.collection?.actionRequired==='sign-in';
 const current=!!(m.available&&!m.historical&&validRemaining(w)&&!ended&&!signin&&age!==null&&age>=0&&age<=Series.FRESH);
 const budget=w?.budget;
 const safe=current&&budget?.status==='budget'&&[budget.today,budget.usedToday,budget.allocation].every(Number.isFinite)&&
   budget.allocation>=0&&budget.usedToday>=0&&Math.abs(budget.today+budget.usedToday-budget.allocation)<1e-6;
 const today=safe?budget.today:null,allocated=safe?budget.allocation:null;
 const dial=safe&&allocated>0?Math.min(100,Math.max(0,100*today/allocated)):null;
 const week=current?w.remaining:null;
 const last=raw.collection?.state??raw.status;
 const status=signin?'signin':ended?'reset':current?'ready':last==='paused'?'paused':last==='offline'?'offline':
  age!==null&&age>Series.FRESH?'stale':['connecting','refreshing'].includes(last)?'connecting':'unavailable';
 const session=limit(p.windows.find(x=>shortWindow(p.name,x)),'session',now);
 const fable=p.name==='Claude'?limit(p.windows.find(x=>x.slot==='seven_day_fable'),'fable',now):null;
 const historic=raw.windows.find(x=>x.key===w?.key)?.lastKnown;
 const duet=p.name==='Claude'&&Duet.view(raw.duet,now);
 return {name:p.name,...(duet?{duet}:{}),raw,model:m,session,fable,bank:m.manualResets,current,ended,expires,observed,status,
  week,today,used:safe?budget.usedToday:null,allocated,dial,estimated:safe&&/first|estimate|infer|reconstruct/i.test(budget.basis||''),
  previous:!current&&finite(historic?.remaining)!==null?historic.remaining:null,
  over:today!==null&&today<-.005,blocked:week===0||session?.remaining===0,
  basis:budget?.basis,periodEnd:asTime(budget?.periodEnd),activeHours:finite(budget?.todayHours)};
}
function nextResets(accounts,now){
 const result=[];
 for(const a of accounts){
  for(const w of [a.session,a.fable,{kind:'week',reset:a.expires,remaining:a.week}]){
   if(w?.reset>now&&w.remaining!==null)result.push({...w,name:a.name});
  }
 }
 return result.sort((a,b)=>a.reset-b.reset);
}
function refillNote(refill,zone){
 if(!Number.isFinite(refill?.at)||!Number.isFinite(refill.used))return '';
 return 'Refill first seen '+stamp(refill.at,zone)+' with '+percent(100-refill.used)+' left. Pacer spreads that balance over the scheduled hours until the usual reset.';
}
function graphRows(account,now){
 const series=Series.view(account.raw,now);
 const empty={name:account.name,segments:[],plan:[],days:[],ended:account.ended};
 if(!series.available)return empty;
 const point=sample=>({x:(sample.at-series.start)/(series.end-series.start),at:sample.at,amount:sample.used});
 const daily=Series.allowanceDays(series,now);
 const days=daily.days.map(d=>{
  const today=d.current&&account.current&&account.allocated!==null;
  return {key:d.day,at:d.start,current:d.current,future:d.future,
   used:today?account.used:finite(d.actual.used),
   budget:today?account.allocated:finite(d.allowance),
   reference:!today&&d.allowanceKind!=='saved',
   partial:today?account.estimated:d.actual.lowerBound,
   estimated:d.actual.interpolated};
 });
 return {...empty,days,refill:series.refill,segments:series.segments.map(segment=>segment.map(point)),
  plan:(series.plan?.points||[]).map(point),planned:finite(series.expected),
  delta:finite(series.delta),conflicts:series.conflicts,decreases:series.decreases,
  start:series.start,end:series.end,latest:series.latest&&!series.latestConflict?point(series.latest):null};
}
// The even pace from the last reading that would use exactly 100% at the reset.
function pathToFull({latest,ended}){
 return latest&&!ended&&latest.x<1&&latest.amount<100?[latest,{x:1,amount:100}]:null;
}
module.exports={pathToFull,view,percent,duration,stamp,nextResets,graphRows,refillNote};
