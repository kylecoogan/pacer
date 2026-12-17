'use strict';
const Active=require('../pace/active-time.js');
const Manual=require('./manual-resets.js');
const Weekly=require('../pace/weekly-series.js');
const Weights=require('../pace/weekday-weights.js');
const finite=n=>typeof n==='number'&&Number.isFinite(n)?n:null;
const date=v=>typeof v==='string'&&/(Z|[+-]\d\d:\d\d)$/.test(v)&&Number.isFinite(Date.parse(v))?v:null;
const text=v=>typeof v==='string'?v:'';
const copy=v=>v?JSON.parse(JSON.stringify(v)):null;
const FRESH=15*60000;
function build(name,raw,now=Date.now()){
 const at=date(name==='Codex'?raw?.lastSuccess:raw?.source?.lastReceivedAt);
 const blocked=!raw?'offline':raw.paused?'paused':raw.error||raw.allowanceError?'error':name==='Claude'&&!raw.access?.numeric?raw.access?.status||'unavailable':null;
 const reason=!raw?'The existing local pacer is unavailable.':raw.error||raw.allowanceError||raw.access?.reason||'';
 const windows=(name==='Codex'?raw?.pace:raw?.windows)||[];
 const result={name,status:blocked||'connected',reason:text(reason),observedAt:at,refreshMinutes:name==='Codex'?(raw?.refreshSeconds||300)/60:raw?.refreshIntervalMinutes||5,mode:name==='Codex'?(raw?.automatic?'Automatic official quota collection':'Manual source mode'):text(raw?.sourceMode),resident:name==='Codex'?!!raw?.resident:!!raw?.automaticAccountPolling,lastAttempt:date(raw?.lastAttempt),settings:copy(raw?.settings)||{},notices:(raw?.notices||[]).map(n=>({title:text(n.title),text:text(n.text),kind:text(n.kind),at:date(n.at)})),sourceDetails:name==='Claude'?{readerState:text(raw?.reader?.state),readerReason:text(raw?.reader?.reason),confidence:text(raw?.source?.confidence),providerFetchedAt:date(raw?.source?.accountFetchedAt),desktopVerified:raw?.source?.desktopOnlyFreshnessVerified===true,percentPrecision:finite(raw?.source?.percentPrecisionPoints),extraUsageEnabled:raw?.source?.extraUsageEnabled??null}:null,windows:[]};
 for(const input of windows){
  const p=name==='Codex'?input:input.pace||{},o=p.latest||(name==='Claude'?{limitId:'claude',slot:input.slot,label:input.slot,resetAt:input.resetAt}:null);if(!o)continue;
  const captured=date(o.observedAt),reset=date(name==='Codex'?o.resetAt:input.resetAt),start=date(o.startAt);
  const age=captured?now-Date.parse(captured):Infinity;
  const status=blocked||(!captured||!reset||age<0?'unavailable':now>=Date.parse(reset)||p.state==='reset'?'reset':age>FRESH||p.stale?'stale':name==='Claude'&&!input.numeric?input.status||'unavailable':'ready');
  const numeric=status==='ready',b=p?.budget||input.budget,d=name==='Codex'?p.display:input.daily;
  const dayEnded=date(b?.periodEnd)&&now>=Date.parse(b.periodEnd);
  const budgetValid=numeric&&!dayEnded&&b?.status==='budget'&&finite(b.today)!==null;
  const allocation=budgetValid&&finite(b.allocation)!==null&&b.allocation>=0?b.allocation:null;
  const usedToday=allocation!==null&&finite(b.usedToday)!==null&&b.usedToday>=0&&Math.abs(allocation-b.usedToday-b.today)<1e-7*Math.max(1,allocation,b.usedToday,Math.abs(b.today))?b.usedToday:null;
  const history=name==='Codex'?(raw.observations||[]).filter(r=>r.limitId===o.limitId&&r.slot===o.slot&&Date.parse(r.resetAt)===Date.parse(o.resetAt)&&Date.parse(r.startAt)===Date.parse(o.startAt)).sort((a,b)=>Date.parse(a.observedAt)-Date.parse(b.observedAt)):[];
  let hours=0,last=Date.parse(start);const total=finite(p.weekdayPlanning?p.weightedTotalActiveHours:p.totalActiveHours);const chart=[];
  if(start&&total>0)for(const r of history){const at=Date.parse(r.observedAt);if(!Number.isFinite(at)||at<last||finite(r.usedPercent)===null)continue;hours+=(p.weekdayPlanning?Weights.duration:Active.duration)(last,at,p.activePreferences||raw.settings)/Active.HOUR;last=at;chart.push({x:Math.min(1,Math.max(0,hours/total)),used:r.usedPercent,at:r.observedAt});}
  const weeklyCycle=Weekly.cycle(name,o,p.activePreferences||raw.settings);
  result.windows.push({key:JSON.stringify([o.limitId,o.slot]),limitId:text(o.limitId),slot:text(o.slot),label:text(o.label)||text(o.limitId)+' '+text(o.slot),status,numeric,reason:text(blocked?reason:input.sourceReason)||text(b?.reason),observedAt:captured,startAt:start,resetAt:reset,startInferred:o.startInferred===true,source:text(o.source),used:numeric?finite(p.used):null,remaining:numeric?finite(p.remaining):null,
   weeklyCycle,weeklySamples:Weekly.rows(name,raw.observations,weeklyCycle),
   budget:{status:budgetValid?'budget':!numeric?status:dayEnded?'unknown':b?.status||status,reason:dayEnded?'The budget day ended. Waiting for a new morning observation.':text(b?.reason),today:budgetValid?b.today:null,usedToday,allocation,hourly:budgetValid?finite(b.hourly):null,todayHours:budgetValid?finite(b.todayHours):null,overspent:budgetValid?finite(b.overspent):null,day:text(b?.day),basis:text(b?.basis),allocationAt:date(b?.allocationAt),periodEnd:date(b?.periodEnd),baselineUsed:finite(b?.baselineUsed),weekdayPlanning:copy(b?.weekdayPlanning),baselineSources:(b?.record?.sources||[]).map(r=>({at:date(r.observedAt),used:finite(r.usedPercent)}))},
   adaptive:numeric?copy(d)||{status:'unknown',reason:'An observed daily interval is required.'}:{status,reason:text(reason)||'Current pacing guidance is unavailable.'},
   fixed:numeric?{weekdayPlanning:copy(p.weekdayPlanning),state:text(p.state),elapsedPercent:finite(p.elapsed*100),calendarElapsedPercent:finite(p.calendarElapsed*100),gap:finite(p.gap),remainingHours:finite(p.remainingActiveHours),totalHours:finite(p.totalActiveHours),elapsedHours:finite(p.elapsedActiveHours),preferences:copy(p.activePreferences)||{},averagePerWakingDay:p.remainingActiveHours>0?p.remaining/(p.remainingActiveHours/((p.activePreferences?.endHour??24)-(p.activePreferences?.startHour??8))):null,projection:finite(p.projection),projectedUsedAtReset:finite(p.projectedUsedAtReset),rateBasis:text(p.rateBasis)}:null,
   chartAxis:p.weekdayPlanning?'weighted waking time':'waking time',notes:[...new Set((p.notes||[]).map(text).filter(Boolean))],historyCount:history.length,history:history.slice(-30).reverse().map(r=>({at:date(r.observedAt),used:finite(r.usedPercent),reset:date(r.resetAt)})),chart});
 }
 result.manualResets=Manual.fromSource(name,raw);
 return result;
}
module.exports={build,FRESH};
