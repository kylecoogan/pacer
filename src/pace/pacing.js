(function(root, factory) {
  const api=factory();
  if(typeof module==='object'&&module.exports) module.exports=api;
  else root.Pacing=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const DAY=86400000;
  const CLOCK_SKEW=5*60000,JITTER=10000;
  const Active=typeof module==='object'&&module.exports?require('./active-time.js'):globalThis.ActiveTime;
  function timestamp(value){
    if(typeof value==='number'&&Number.isFinite(value)) return value;
    // Imports require an explicit zone; local form values are converted before this API.
    if(typeof value!=='string'||!/(Z|[+-]\d{2}:\d{2})$/i.test(value)) return NaN;
    return Date.parse(value);
  }
  function validate(o){
    if(!o||typeof o!=='object') throw new Error('Observation must be an object.');
    for(const field of ['observedAt','startAt','resetAt']) if(!Number.isFinite(timestamp(o[field]))) throw new Error(field+' must be an ISO timestamp with timezone.');
    if(typeof o.usedPercent!=='number'||!Number.isFinite(o.usedPercent)||o.usedPercent<0) throw new Error('Used percent must be a nonnegative number.');
    if(timestamp(o.resetAt)<=timestamp(o.startAt)) throw new Error('Reset must follow window start.');
    if(timestamp(o.observedAt)<timestamp(o.startAt)||timestamp(o.observedAt)>=timestamp(o.resetAt)) throw new Error('Observation must be within its quota window. Check the reset and duration.');
    if(typeof o.limitId!=='string'||!o.limitId.trim()||typeof o.slot!=='string'||!o.slot.trim()) throw new Error('Quota bucket and window label are required.');
    return {...o,source:typeof o.source==='string'?o.source:'manual',limitId:o.limitId.trim(),slot:o.slot.trim()};
  }
  const key=o=>JSON.stringify([o.limitId,o.slot,timestamp(o.startAt),timestamp(o.resetAt)]);
  function analyze(input,now=Date.now(),preferences={},refill=null){
    const observations=input.map(validate).sort((a,b)=>timestamp(a.observedAt)-timestamp(b.observedAt));
    if(!observations.length) return {state:'missing',notes:['Add a reading to calculate pace.']};
    if(!Number.isFinite(now)) throw new Error('Invalid current time.');
    const latest=observations.at(-1),cycleStart=timestamp(latest.startAt),reset=timestamp(latest.resetAt),at=timestamp(latest.observedAt);
    // Keep the reported cycle for identity and freshness. The refill begins
    // a new interval for measuring burn, including a partial Fable refund.
    const start=refill?.at??cycleStart,initial=refill?.used??0;
    const samples=observations.filter(o=>key(o)===key(latest));
    const activePreferences=Active.prefs(preferences),totalActiveHours=Active.duration(start,reset,activePreferences)/Active.HOUR,elapsedActiveHours=Active.duration(start,at,activePreferences)/Active.HOUR;
    const remainingActiveHours=Active.duration(Math.max(start,now),reset,activePreferences)/Active.HOUR;
    const used=latest.usedPercent, remaining=Math.max(0,100-used),calendarElapsed=(at-cycleStart)/(reset-cycleStart),elapsed=totalActiveHours>0?elapsedActiveHours/totalActiveHours:0,elapsedNow=totalActiveHours>0?Active.duration(start,Math.min(reset,Math.max(start,now)),activePreferences)/Active.HOUR/totalActiveHours:0;
    const gap=used-initial-(100-initial)*elapsed;
    let state=used>=100?'exhausted':Math.abs(gap)<=5?'on-pace':gap>5?'too-fast':'too-slow';
    if(totalActiveHours===0&&used<100)state='no-active-time';
    const notes=[];
    if(now<at){state='future';notes.push('Reading is in the future. Check the clock or timezone.');}
    else if(now>=reset){state='reset';notes.push('This window has ended. Add a fresh reading; a new budget is not assumed.');}
    const ageMs=Math.max(0,now-at),stale=ageMs>Math.min(DAY,Math.max(3600000,(reset-cycleStart)*.1));
    if(stale) notes.push('Stale reading: remaining is last observed, not a live balance.');
    const rates=[],gaps=[];
    for(let i=1;i<samples.length;i++){
      const dt=timestamp(samples[i].observedAt)-timestamp(samples[i-1].observedAt),delta=samples[i].usedPercent-samples[i-1].usedPercent;
      if(dt===0){if(delta!==0) notes.push('Conflicting readings at the same time.');continue;}
      if(delta<0){notes.push('Usage decreased within one window: possible adjustment or unrecorded reset.');continue;}
      const activeDt=Active.duration(timestamp(samples[i-1].observedAt),timestamp(samples[i].observedAt),activePreferences)/Active.HOUR;
      if(activeDt>0)rates.push(delta/activeDt);else if(delta>0)notes.push('Consumption during quiet hours is included in actual usage.');gaps.push(dt);
    }
    const wholeHourlyRate=elapsedActiveHours>0&&used>=initial?(used-initial)/elapsedActiveHours:null;
    const activeHoursPerDay=activePreferences.endHour-activePreferences.startHour;
    const wholeRate=wholeHourlyRate===null?null:wholeHourlyRate*activeHoursPerDay;
    // Whole-window rate has a clear origin and avoids weighting short rounded intervals.
    const first=samples[0],span=at-timestamp(first.observedAt),delta=used-first.usedPercent;
    const anomalous=notes.some(n=>/decreased|Conflicting/.test(n));
    const activeSpan=Active.duration(timestamp(first.observedAt),at,activePreferences)/Active.HOUR;
    const enoughTrend=samples.length>=3&&activeSpan>=2&&delta>=2;
    const recentHourlyRate=enoughTrend&&!anomalous?delta/activeSpan:null;
    if(samples.length>1&&!enoughTrend)notes.push('Recent samples have too little waking-hour coverage or rounded change; forecast uses the full-window average.');
    const recentRate=recentHourlyRate===null?null:recentHourlyRate*activeHoursPerDay;
    const hourlyRate=recentHourlyRate??wholeHourlyRate,rate=recentRate??wholeRate;
    const projection=hourlyRate>0?Active.advance(at,remaining/hourlyRate,activePreferences):null;
    const projectedUsedAtReset=hourlyRate===null?null:used+hourlyRate*(Active.duration(at,reset,activePreferences)/Active.HOUR);
    if(samples.length<3) notes.push('Sparse observations: forecast assumes the observed pace continues.');
    if(gaps.length>1&&Math.max(...gaps)>3*Math.min(...gaps)) notes.push('Irregular sampling: short bursts and quiet periods may be missed.');
    if(rates.length>1&&Math.max(...rates)>2*Math.max(.01,Math.min(...rates))) notes.push('Variable usage: interval rates are a scenario range, not a confidence interval.');
    if(anomalous) notes.push('Recent trend is unreliable; forecast uses the whole-window average.');
    if(rate===0) notes.push('No observed burn: exhaustion cannot be projected at this pace.');
    if(at===start&&used>initial) notes.push('Usage at the window start: insufficient elapsed time for a rate.');
    notes.push('Percent readings may be rounded. Window start is inferred from reset minus duration unless supplied.');
    const sustainablePerActiveHour=now>=reset||now<at||remainingActiveHours<=0?null:remaining/remainingActiveHours;
    const today=Active.parts(now,activePreferences).day,todayActiveHours=Active.duration(Math.max(start,now),Math.min(reset,now+36*Active.HOUR),activePreferences,today)/Active.HOUR;
    return {state,latest,used,remaining,elapsed,elapsedNow,calendarElapsed,gap,ageMs,stale,sampleCount:samples.length,wholeRate,recentRate,rate,hourlyRate,activePreferences,totalActiveHours,elapsedActiveHours,remainingActiveHours,todayActiveHours,sustainablePerActiveHour,todayBudget:sustainablePerActiveHour===null?null:sustainablePerActiveHour*todayActiveHours,idealRemaining:(100-initial)*(1-elapsedNow),fixedHourlyTarget:totalActiveHours>0?(100-initial)/totalActiveHours:null,rateBasis:recentRate!==null?'between readings':refill?'since refill':'whole-window average',projection,projectedUsedAtReset,sustainablePerDay:sustainablePerActiveHour===null?null:sustainablePerActiveHour*activeHoursPerDay,rateRange:rates.length>1?[Math.min(...rates)*activeHoursPerDay,Math.max(...rates)*activeHoursPerDay]:null,notes};
  }
  // Codex gives a window's reset and length, so its start is worked out. An unused window starts "now" by the
  // provider's clock, which is ahead of a slow computer clock on every read. A difference of up to five minutes
  // moves the window to the reading and keeps its length. A larger one would distort the pace, so it is refused.
  function inferredWindow(resetsAt,minutes,at){
    const length=minutes*60000,reset=resetsAt*1000,start=reset-length;
    const refuse=text=>{throw Object.assign(new Error(text),{clock:true});};
    if(start-at>CLOCK_SKEW) refuse('This computer\u2019s clock looks about '+Math.round((start-at)/60000)+' minutes slow. Set the time automatically, then refresh.');
    if(at>=reset) refuse('The provider returned a window that has already ended. If this continues, this computer\u2019s clock may be fast. Set the time automatically, then refresh.');
    const from=Math.min(start,at);
    return {startAt:new Date(from).toISOString(),reportedStartAt:new Date(start).toISOString(),startInferred:true,resetAt:new Date(from+length).toISOString()};
  }
  // An unused window is a placeholder: the provider moves it to "now" on every read. These helpers compare the starts
  // that the provider reported. Readings saved before reportedStartAt existed never count as placeholders.
  const started=o=>timestamp(o.reportedStartAt??o.startAt);
  const reportedKey=o=>JSON.stringify([o.limitId,o.slot,started(o),started(o)+timestamp(o.resetAt)-timestamp(o.startAt)]);
  const isPlaceholder=o=>o.startInferred===true&&!!o.reportedStartAt&&o.usedPercent===0&&Math.abs(timestamp(o.observedAt)-started(o))<=CLOCK_SKEW;
  const sameLimit=(a,b)=>a.limitId===b.limitId&&a.slot===b.slot;
  // How far the start moved, compared with the time between the two readings. Zero for a moving window.
  const drift=(a,b)=>Math.abs(started(b)-started(a)-(timestamp(b.observedAt)-timestamp(a.observedAt)));
  // Returns the keys of placeholders that the latest one replaces. The window must have been seen once, at its start,
  // and have moved exactly as far as the clock before it ended. Anything less certain stays in the history.
  function replacedPlaceholders(rows){
    const limits=new Map(),keys=new Set();
    for(const row of rows){const id=JSON.stringify([row.limitId,row.slot]);if(!limits.has(id))limits.set(id,[]);limits.get(id).push(row);}
    for(const all of limits.values()){
      const sorted=all.sort((a,b)=>timestamp(a.observedAt)-timestamp(b.observedAt)),latest=sorted.at(-1),length=o=>timestamp(o.resetAt)-timestamp(o.startAt);
      if(!isPlaceholder(latest)) continue;
      for(let i=sorted.length-2;i>=0&&isPlaceholder(sorted[i]);i--){
        const old=sorted[i],seenAgain=sorted.some(o=>o!==old&&Math.abs(started(o)-started(old))<=JITTER);
        if(!seenAgain&&drift(old,latest)<=JITTER&&length(old)===length(latest)&&timestamp(latest.observedAt)<timestamp(old.resetAt)) keys.add(key(old));
      }
    }
    return keys;
  }
  // True when the previous window was never seen to be in use or fixed, so the next one is not a reset to tell about.
  function leftUnused(history,previous,next){
    return isPlaceholder(previous)&&timestamp(next.observedAt)<timestamp(previous.resetAt)&&
      !history.some(o=>o!==previous&&sameLimit(o,previous)&&Math.abs(started(o)-started(previous))<=JITTER&&drift(o,previous)>JITTER);
  }
  function parseImport(payload,observedAt){
    if(Array.isArray(payload)) return payload.map(validate);
    if(Array.isArray(payload?.observations)) return payload.observations.map(validate);
    const body=payload?.result??payload?.params??payload;
    const buckets=body?.rateLimitsByLimitId??(body?.rateLimits?{[body.rateLimits.limitId||'codex']:body.rateLimits}:null);
    if(!buckets) throw new Error('Expected an observation array or documented rateLimits / rateLimitsByLimitId JSON.');
    const at=timestamp(payload.observedAt??observedAt);
    if(!Number.isFinite(at)) throw new Error('Set the snapshot capture time before importing.');
    const out=[];
    for(const [limitId,bucket] of Object.entries(buckets)){
      for(const slot of ['primary','secondary']){
        const w=bucket?.[slot];if(w==null) continue;
        if(typeof w.windowDurationMins!=='number'||w.windowDurationMins<=0||typeof w.resetsAt!=='number'||!Number.isFinite(w.resetsAt)) throw new Error('Missing duration or reset in '+limitId+' '+slot+'.');
        out.push(validate({limitId,slot,label:bucket.limitName||limitId,usedPercent:w.usedPercent,observedAt:new Date(at).toISOString(),...inferredWindow(w.resetsAt,w.windowDurationMins,at),source:'imported app-server snapshot (user supplied)'}));
      }
    }
    if(!out.length) throw new Error('No quota windows were returned; no budget is inferred.');
    return out;
  }
  return {analyze,validate,key,reportedKey,replacedPlaceholders,leftUnused,parseImport,timestamp,DAY};
});
