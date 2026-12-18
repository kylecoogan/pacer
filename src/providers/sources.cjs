'use strict';
const path=require('node:path');
const SOURCES=[{name:'Codex',port:4317,exe:'CodexPace.exe'},{name:'Claude',port:4318,exe:'ClaudePacer-v0.3.exe'}],RECOVERY_DELAYS=[60000,120000,300000],MAX_RECOVERY_CHECKS=3;
// A failed process probe is unknown, never evidence that a collector is running.
function processState(error,output){if(error)return null;const text=String(output||'').trim();return text==='running'?true:text==='stopped'?false:null;}
function create({config={},reachable,running,exists,launch,quitting=()=>false,now=Date.now}){
 const attempts=new Map(),states=new Map(),health=new Map();let pending=null;
 const record=name=>{if(!health.has(name))health.set(name,{missingReads:0,checks:0,checkedAt:0,nextCheckAt:0,lastLaunchAt:null});return health.get(name);};
 const set=(name,state,reason)=>{const value={name,state,...(reason?{reason}:{})};states.set(name,value);return value;};
 function observe(name,responded){if(!SOURCES.some(s=>s.name===name))return;const h=record(name);if(responded){h.missingReads=0;h.checks=0;h.nextCheckAt=0;set(name,'available');}else h.missingReads++;}
 async function one(source,recovery=false){
  const {name,port,exe}=source,h=record(name);h.checkedAt=now();h.nextCheckAt=h.checkedAt+RECOVERY_DELAYS[Math.min(h.checks,RECOVERY_DELAYS.length-1)];if(recovery)h.checks++;
  let online=false;try{online=await reachable(port);}catch{}if(online){observe(name,true);return states.get(name);}
  const file=config[name];
  if(typeof file!=='string'||!path.win32.isAbsolute(file)||path.win32.basename(file).toLowerCase()!==exe.toLowerCase()||!exists(file))return set(name,'offline','The existing '+name+' Pacer is closed. Open it, or configure its installed launcher.');
  let present=null;try{present=await running(file);}catch{}
  if(present===true)return set(name,'waiting','The existing '+name+' Pacer is running; waiting for its local status route.');
  if(present!==false)return set(name,'unconfirmed','Could not confirm whether the existing '+name+' Pacer is running. '+(h.checks>=MAX_RECOVERY_CHECKS?'Automatic retries are exhausted; open the existing collector to check it.':'A bounded retry is scheduled; no duplicate was launched.'));
  if(!recovery&&attempts.has(name))return set(name,'offline','The existing '+name+' Pacer did not become available. Open it to check its status.');
  if(recovery&&h.missingReads===0)return set(name,'available');
  try{if(await reachable(port)){observe(name,true);return states.get(name);}}catch{}
  // The checks above take time, and the app can start to quit meanwhile.
  if(quitting())return set(name,'offline','Pacer is closing.');
  attempts.set(name,true);h.lastLaunchAt=now();
  try{await launch(file);return set(name,'starting','Starting the existing '+name+' Pacer.');}catch{return set(name,'offline','The existing '+name+' Pacer could not be opened.');}
 }
 let inProgress=[];
 function start(sources,recovery=false){
  inProgress=sources.map(s=>s.name);
  pending=Promise.all(sources.map(s=>one(s,recovery))).finally(()=>{pending=null;inProgress=[];});
  return pending;
 }
 function ensure(names){
  if(pending)return names?pending.then(()=>ensure(names)):pending;
  return start(SOURCES.filter(s=>!names||names.includes(s.name)));
 }
 function retry(name){
  if(!SOURCES.some(s=>s.name===name))return Promise.resolve([]);
  if(pending)return inProgress.includes(name)?pending:pending.then(()=>retry(name));
  // Only an explicit retry clears the one-time startup attempt. A second
  // process still requires a fresh offline check and a definite stopped probe.
  attempts.delete(name);
  return ensure([name]);
 }
 function recover(names=SOURCES.map(s=>s.name)){
  if(pending)return Promise.resolve([]);
  const due=SOURCES.filter(({name})=>{const h=record(name);if(now()<h.checkedAt){h.checkedAt=h.nextCheckAt=0;h.lastLaunchAt=null;}return names.includes(name)&&h.missingReads>=2&&h.checks<MAX_RECOVERY_CHECKS&&now()>=h.nextCheckAt&&(h.lastLaunchAt===null||now()-h.lastLaunchAt>=RECOVERY_DELAYS[0]);});
  if(!due.length)return Promise.resolve([]);
  return start(due,true);
 }
 function recoveryState(){return SOURCES.map(({name})=>{const h=record(name);return {name,missingReads:h.missingReads,checks:h.checks,retryAt:h.nextCheckAt?new Date(h.nextCheckAt).toISOString():null,automaticRetriesExhausted:h.checks>=MAX_RECOVERY_CHECKS};});}
 return {ensure,retry,recover,observe,recoveryState,states,attempts};
}
module.exports={create,SOURCES,processState,RECOVERY_DELAYS,MAX_RECOVERY_CHECKS};
