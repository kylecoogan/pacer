'use strict';
const Models=require('../usage/models.cjs'),Dashboard=require('../usage/dashboard-model.cjs');
const Schedule=require('../pace/schedule.cjs');
const Series=require('../pace/weekly-series.js');
const WeekdayPlan=require('../pace/weekday-plan.cjs');
const copy=v=>JSON.parse(JSON.stringify(v)),finite=v=>typeof v==='number'&&Number.isFinite(v);
function weekly(name,p){return p.windows.find(w=>name!=='Codex'?w.slot==='seven_day':w.limitId==='codex'&&Date.parse(w.resetAt)-Date.parse(w.startAt)>=6*86400000);}
function failure(name,raw){
 if(name==='Gemini'&&raw?.actionRequired==='sign-in')return {state:'error',actionRequired:'sign-in',reason:raw.error};
 if(!raw)return {state:'offline',reason:'The local '+name+' meter did not respond. Keeping the last successful reading.'};
 if(raw.paused)return {state:'paused',reason:'Collection is paused. Keeping the last successful reading.'};
 if(raw.error||raw.allowanceError)return {state:'error',reason:String(raw.error||raw.allowanceError)};
 if(name==='Claude'&&(raw.reader?.actionRequired==='sign-in'||raw.access?.actionRequired==='sign-in'||(raw.reader?.state==='user-action'||raw.access?.status==='user-action')&&/Not logged in|Please log in/i.test(raw.access?.reason||raw.reader?.reason||'')))return {state:'error',actionRequired:'sign-in',reason:String(raw.access?.reason||raw.reader?.reason||'Claude Code sign-in is required.')};
 if(name==='Claude'&&(raw.reader?.sessionRunning||raw.reader?.state==='starting'))return {state:'refreshing',reason:'The existing Claude reader is checking. Keeping the last successful reading.'};
 return {state:'error',reason:String(raw.access?.reason||raw.reader?.reason||'A complete, valid weekly reading has not arrived. Keeping the last successful reading.')};
}
// A short code for a failed check. The agent report and the attempt log use it instead of provider text.
function failureCode(name,raw,next){
 if(next.actionRequired==='sign-in'||raw?.actionRequired==='sign-in')return 'sign-in';
 if(!raw)return 'no-answer';
 if(next.state==='paused'||next.state==='refreshing')return next.state;
 if(raw.error||raw.allowanceError)return 'read-failed';
 return (raw.access?.status??raw.reader?.state)==='cached'?'cached-screen':'incomplete-reading';
}
// One complete successful provider response is the unit of replacement. Transport and
// reader diagnostics are separate; they can never refresh or partially replace a reading.
class Store{
 constructor({history=null,weekdayWeights=false,schedule=null}={}){this.schedule=weekdayWeights&&schedule?Schedule.normalize(schedule):null;this.good=new Map();this.collection=new Map();this.history=history;this.codexReceiptAt=null;this.weekdayWeights=weekdayWeights;}
 begin(name,now=Date.now()){
  const previous=this.collection.get(name),attemptAt=new Date(now).toISOString();
  if(['error','offline','paused'].includes(previous?.state)){
   this.collection.set(name,{...previous,attemptAt});
  }else{
   this.collection.set(name,{state:'refreshing',reason:previous?.actionRequired?previous.reason:'Checking the existing local meter.',...(previous?.actionRequired?{actionRequired:previous.actionRequired}:{}),attemptAt});
  }
  return this.view(name,now);
 }
 update(name,raw,now=Date.now()){
  let pair,w,claudeSnapshot,source,valid=false;
  const schedule=this.schedule,old=this.good.get(name);
  const previous=old?weekly(name,old.dashboard):this.history?.fallback?.(name,now);
  try{
   if(name==='Claude'&&raw?.access?.numeric&&Array.isArray(raw.windows)){
    // The installed meter supplies current windows. Other sources can also
    // supply prior snapshots. Preserve paired evidence before projecting them.
    const latest=raw.windows.filter(w=>w.numeric&&w.pace?.latest).map(w=>w.pace.latest);
    raw={...raw,observations:Series.pairClaude([...(Array.isArray(raw.observations)?raw.observations:[]),...latest])};
   }
   source=raw;
   if(this.weekdayWeights){
    // Use one quota-file snapshot for both the budget and the chart. The
    // file may have become readable since startup or the last successful poll.
    if(schedule&&name==='Claude'&&raw?.access?.numeric&&!raw.paused&&!raw.error&&!raw.allowanceError){
     claudeSnapshot=this.history?.claudeSnapshot?.();
    }
    const retained=schedule?[...(previous?.weeklySamples??[]),...(claudeSnapshot?.rows??[])]:[];
    raw=WeekdayPlan.project(name,raw,now,schedule?.weekdayWeights,schedule,retained);
   }
   pair={model:Models.normalize(name,raw,now),dashboard:Dashboard.build(name,raw,now)};w=weekly(name,pair.dashboard);valid=!!raw&&!raw.paused&&!raw.error&&!raw.allowanceError&&w?.numeric===true&&finite(pair.model.weeklyRemaining)&&pair.model.weeklyRemaining===w.remaining&&pair.model.observedAt===w.observedAt&&pair.model.resetAt===w.resetAt&&pair.model.daily===(w.budget.status==='budget'?w.budget.today:null)&&pair.model.usedToday===w.budget.usedToday;}catch{}
  const at=w?.observedAt;
  if(name==='Codex'){
   const official=raw?.automatic===true&&raw.snapshot?.observedAt===at;
   const legacy=raw?.automatic===undefined&&raw?.snapshot===undefined&&w?.source==='official app-server automatic';
   const confirmed=!!at&&raw?.lastSuccess===at&&(official||legacy)&&Date.parse(at)<=now;
   valid=valid&&confirmed;
   if(confirmed&&(!this.codexReceiptAt||Date.parse(at)>Date.parse(this.codexReceiptAt)))this.codexReceiptAt=at;
  }
  const previousAt=Date.parse(previous?.observedAt??previous?.weeklyCycle?.latest?.observedAt);
  if(valid&&Number.isFinite(previousAt)){
   const changed=Date.parse(w.resetAt)!==Date.parse(previous.resetAt);
   if(Date.parse(at)<previousAt||changed&&Date.parse(at)===previousAt)valid=false;
  }
  const attemptAt=this.collection.get(name)?.attemptAt||new Date(now).toISOString();
  if(valid){
   // Persist provider evidence only. A local schedule must never become a source allocation.
   if(this.history)pair.dashboard=this.history.enrich(name,schedule?source:raw,pair.dashboard,claudeSnapshot);
   if(schedule)for(const window of pair.dashboard.windows)Schedule.chart(name,window,schedule);
   this.good.set(name,copy(pair));this.collection.set(name,{state:name==='Claude'&&raw.reader?.sessionRunning?'refreshing':'connected',reason:'',attemptAt,receivedAt:new Date(now).toISOString()});}
  else {const next=failure(name,raw);next.code=failureCode(name,raw,next);const previous=this.collection.get(name);if(next.state==='refreshing'&&previous?.actionRequired)next.actionRequired=previous.actionRequired;this.collection.set(name,{...next,attemptAt,receivedAt:new Date(now).toISOString()});}
  return this.view(name,now);
 }
 view(name,now=Date.now()){
  const saved=this.good.get(name),archive=saved?null:(this.weekdayWeights?WeekdayPlan.archive(this.history?.fallback(name,now)):this.history?.fallback(name,now))||null,archiveAt=Array.isArray(archive?.weeklySamples)?archive.weeklySamples.reduce((latest,row)=>Number.isFinite(Date.parse(row.observedAt))&&Date.parse(row.observedAt)<=now&&(!latest||Date.parse(row.observedAt)>Date.parse(latest))?row.observedAt:latest,null):null,collection={...(this.collection.get(name)||{state:'refreshing',reason:'Waiting for the first valid reading.'}),sourceObservedAt:saved?.model.observedAt||archiveAt||null,hasLastGood:!!saved};
  if(this.schedule&&archive)Schedule.chart(name,archive,this.schedule);
  if(!saved&&name==='Codex'&&this.codexReceiptAt&&(!archiveAt||Date.parse(this.codexReceiptAt)>Date.parse(archiveAt))){
   collection.sourceObservedAt=this.codexReceiptAt;
  }
  if(!saved){const status=collection.state==='refreshing'?'connecting':collection.state==='error'?'unavailable':collection.state;return {model:{...Models.off(name,status,collection.reason),collection,archiveResetAt:archive?.resetAt},dashboard:{...Dashboard.build(name,null,now),status,reason:collection.reason,collection,weeklyArchive:archive}};}
  const pair=copy(saved);
  if(['error','offline','paused'].includes(collection.state)||collection.actionRequired){
   let manualResets=copy(saved.model.manualResets);
   if(name==='Codex'&&manualResets.status==='available'){
    manualResets={...manualResets,status:'stale',reason:'Last successful reset count was reported at '+manualResets.observedAt+'.'};
   }
   pair.model={...Models.off(name,collection.state,collection.reason),observedAt:saved.model.observedAt,manualResets};
   pair.dashboard.manualResets=copy(manualResets);
   pair.dashboard.status=collection.state;pair.dashboard.reason=collection.reason;
   pair.dashboard.windows=pair.dashboard.windows.map(w=>({...w,numeric:false,status:collection.state,saved:{numeric:w.numeric,status:w.status}}));
  }
  pair.model.lastKnown=copy(saved.model);pair.model.collection=collection;
  pair.dashboard.collection=collection;pair.dashboard.windows=pair.dashboard.windows.map(w=>({...w,lastKnown:copy(w)}));
  return pair;
 }
}
module.exports={Store};
