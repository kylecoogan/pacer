(function(root,factory){if(typeof module==='object')module.exports=factory();else root.readingHistory=factory();})(typeof window==='object'?window:globalThis,function(){
 'use strict';
 const finite=v=>typeof v==='number'&&Number.isFinite(v);
 function label(item,now=Date.now()){
  const c=item?.collection,at=c?.sourceObservedAt||item?.observedAt,age=now-Date.parse(at),ageText=Number.isFinite(age)&&age>=0?(age<60000?'just now':Math.floor(age/60000)+'m ago'):'age unknown';
  if(!c)return null;
  if(c.actionRequired==='sign-in')return {state:'error',text:'Sign-in required \u00b7 '+(at?ageText:'no reading'),short:'sign-in',reason:[c.reason,at?'Last successful source reading: '+at+'.':'No successful source reading yet.'].filter(Boolean).join(' ')};
  const stale=age>15*60000;
  const ended=item.status==='reset'||item.windows?.some(w=>(w.slot==='seven_day'||w.limitId==='codex'&&Date.parse(w.resetAt)-Date.parse(w.startAt)>=6*86400000)&&now>=Date.parse(w.resetAt));
  if(item.name==='Codex'&&(stale||ended||['error','offline','paused'].includes(c.state))){
   const stamp=Number.isFinite(Date.parse(at))?new Date(at).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):null;
   const text=stamp?'Stale · last refresh '+stamp:'Stale · no successful refresh';
   const reason=[c.reason,stamp?'Last successful source reading: '+at+'.':'No successful source reading yet.'].filter(Boolean).join(' ');
   return {state:'stale',text,short:text,reason};
  }
  const state=ended?'reset':stale?'stale':c.state;
  const prefix=state==='refreshing'?'Checking':state==='error'?'Check failed':state==='offline'?'Meter offline':state==='paused'?'Paused':state==='stale'?'Stale':state==='reset'?'Window ended':state==='update-ready'?'Update ready':null;
  return {state,text:prefix?prefix+' · '+(at?ageText:'no reading'):ageText,short:prefix?(state==='refreshing'?'check':state==='error'?'error':state==='offline'?'offline':state):'',reason:[c.reason,at?'Last successful source reading: '+at+'.':'No successful source reading yet.'].filter(Boolean).join(' ')};
 }
 // Historical values remain visible; all current guidance is still governed by the
 // unchanged freshness/reset gates. Never use this snapshot to calculate a new plan.
 function model(current){
  const old=current.lastKnown;if(!old||finite(current.weeklyRemaining))return current;
  return {...current,daily:old.daily,usedToday:old.usedToday,allocation:old.allocation,weeklyRemaining:old.weeklyRemaining,sessionRemaining:old.sessionRemaining,resetAt:old.resetAt,sessionResetAt:old.sessionResetAt,wakePreferences:old.wakePreferences,observedAt:old.observedAt,historical:true};
 }
 function windowReading(w){return w?.numeric?w:w?.lastKnown||null;}
 function weeklyBoundary(item){
  const w=item.windows?.find(w=>w.slot==='seven_day'||w.limitId==='codex'&&Date.parse(w.resetAt)-Date.parse(w.startAt)>=6*86400000);
  return Date.parse(w?.resetAt??item.weeklyArchive?.resetAt??item.resetAt??item.lastKnown?.resetAt??item.archiveResetAt);
 }
 function afterWeeklyReset(item,now=Date.now()){return now>=weeklyBoundary(item)}
 return {label,model,windowReading,weeklyBoundary,afterWeeklyReset};
});
