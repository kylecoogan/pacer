'use strict';
const {preferences}=require('./agent-advice.cjs');
const {view}=require('../ui/orbit-model.cjs');
const Series=require('../pace/weekly-series.js');
const path=require('node:path'),fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const finite=value=>Number.isFinite(value)?value:null;
const failed=['error','offline','paused'];
// The provider's last good reading, as it was when it was read. A later check that failed, got no answer or found
// a sign-in problem blanks the dashboard's current numbers; it does not change what the provider reported before.
function lastGood(raw){
 const at=Date.parse(raw.collection?.sourceObservedAt);
 if(!raw.collection?.hasLastGood||!Number.isSafeInteger(at))return null;
 const {actionRequired,...collection}=raw.collection;
 const then={...raw,status:'connected',collection:{...collection,state:'connected'},
  windows:raw.windows.map(({saved,...w})=>saved?{...w,...saved}:w)};
 const a=view(then,at),weekly=Series.view(then,at);
 if(!a.current||a.observed!==at)return null;
 return {observedAt:at,weekLeft:a.week,resetAt:a.expires,todayLeft:a.today,budget:a.allocated,dayEnds:a.periodEnd,
  estimated:a.estimated,delta:pace(weekly,at)};
}
const pace=(weekly,at)=>weekly.available&&!weekly.latestConflict&&weekly.latest?.at===at?finite(weekly.delta):null;
// What the app's latest check of this provider did. It holds codes and times only, never provider text.
function attempt(collection){
 const at=Date.parse(collection?.attemptAt);
 return collection?{at:Number.isSafeInteger(at)?at:null,state:collection.state,
  reason:collection.code??(failed.includes(collection.state)?'check-failed':null)}:null;
}
function report(dashboard,settings,now=Date.now()){
 const accounts=dashboard.map(raw=>{
  const a=view(raw,now),weekly=Series.view(raw,now);
  const limit=w=>w?{left:w.remaining,observedAt:w.observedAt,resetAt:w.reset}:null;
  const expiring=a.bank.credits?.filter(c=>Number.isSafeInteger(c.expiresAt)).map(c=>c.expiresAt*1000)||[];
  return {name:a.name,state:raw.collection?.code==='sign-in'?'signin':a.status,observedAt:a.observed,weekLeft:a.week,resetAt:a.expires,
   todayLeft:a.today,budget:a.allocated,dayEnds:a.periodEnd,estimated:a.estimated,
   delta:a.current?pace(weekly,a.observed):null,
   session:limit(a.session),fable:limit(a.fable),last:lastGood(raw),
   // A refill restarts the week's count, so an average pace starts there.
   ...(weekly.refill?{refill:{at:weekly.refill.at,left:100-weekly.refill.used}}:{}),attempt:attempt(raw.collection),
   banked:a.current&&a.bank.status==='available'?{remaining:a.bank.remaining,
    observedAt:Date.parse(a.bank.observedAt),expiresAt:expiring.length?Math.min(...expiring):null}:null};
 });
 return {version:1,updatedAt:now,accounts,preferences:preferences(settings,accounts.map(a=>a.name))};
}
const pause=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms);
// Windows refuses to replace a file while an agent has it open. Each read takes a moment, so try a few times.
function replace(from,to){
 for(let tries=5;;pause(10))try{return fs.renameSync(from,to)}
 catch(error){if(--tries<1||!['EPERM','EACCES','EBUSY'].includes(error.code))throw error}
}
function publish(file,data){
 fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
 const tmp=file+'.'+randomUUID()+'.tmp';
 try{
  fs.writeFileSync(tmp,JSON.stringify(data?.preferences?.enabled?data:{version:1,disabled:true}),{flag:'wx',mode:0o600});
  replace(tmp,file);
 }finally{try{fs.unlinkSync(tmp)}catch{}}
}
module.exports={report,publish};
