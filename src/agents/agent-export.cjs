'use strict';
const {preferences}=require('./agent-advice.cjs');
const {view}=require('../ui/orbit-model.cjs');
const Series=require('../pace/weekly-series.js');
const path=require('node:path'),fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const finite=value=>Number.isFinite(value)?value:null;
function report(dashboard,settings,now=Date.now()){
 const accounts=dashboard.map(raw=>{
  const a=view(raw,now),weekly=Series.view(raw,now);
  const limit=w=>w?{left:w.remaining,observedAt:w.observedAt,resetAt:w.reset}:null;
  const expiring=a.bank.credits?.filter(c=>Number.isSafeInteger(c.expiresAt)).map(c=>c.expiresAt*1000)||[];
  return {name:a.name,state:a.status,observedAt:a.observed,weekLeft:a.week,resetAt:a.expires,
   todayLeft:a.today,budget:a.allocated,dayEnds:a.periodEnd,estimated:a.estimated,
   delta:a.current&&weekly.available&&!weekly.latestConflict&&weekly.latest?.at===a.observed?finite(weekly.delta):null,
   session:limit(a.session),fable:limit(a.fable),
   banked:a.current&&a.bank.status==='available'?{remaining:a.bank.remaining,
    observedAt:Date.parse(a.bank.observedAt),expiresAt:expiring.length?Math.min(...expiring):null}:null};
 });
 return {version:1,updatedAt:now,accounts,preferences:preferences(settings,accounts.map(a=>a.name))};
}
function publish(file,data){
 fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
 const tmp=file+'.'+randomUUID()+'.tmp';
 try{
  fs.writeFileSync(tmp,JSON.stringify(data?.preferences?.enabled?data:{version:1,disabled:true}),{flag:'wx',mode:0o600});
  fs.renameSync(tmp,file);
 }finally{try{fs.unlinkSync(tmp)}catch{}}
}
module.exports={report,publish};
