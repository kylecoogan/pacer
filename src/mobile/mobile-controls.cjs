'use strict';
// This is the complete phone-to-Pacer interface. Never forward desktop IPC,
// diagnostic messages, CLI paths or raw agent status to a paired browser.
const {createHash}=require('node:crypto');
const Setup=require('../settings/setup.cjs');
const {handoffSettings}=require('../agents/agent-advice.cjs');
const clients=['codex','claude','antigravity','copilot'];
const states=['missing','paused','unavailable','signin','waiting','detected','connected','stale'];
// Fixed codes only: a refused shortcut names the action, never the key or reason.
const saveErrors=['shortcut_peek','shortcut_toggle','shortcut','agent_links'];
const exact=(value,fields)=>value&&typeof value==='object'&&!Array.isArray(value)&&
 Object.keys(value).length===fields.length&&fields.every(k=>Object.hasOwn(value,k));
const subset=(list,options)=>Array.isArray(list)&&list.length<=options.length&&new Set(list).size===list.length&&list.every(v=>options.includes(v));
const number=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
const revision=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const failure=(status,error)=>({status,body:{error}});
const invalid=()=>failure(400,'invalid');
const ok=body=>({status:200,body});
function publicSettings(source){
 const {providers,schedule,agents,shortcuts}=Setup.validate(source);
 return {providers,schedule,agents,shortcuts};
}
function validate(value){
 const keys=['providers','schedule','agents','shortcuts'];
 if(!exact(value,keys))return null;
 const {providers,schedule,agents:a,shortcuts}=value;
 if(!subset(providers,Setup.names)||!providers.length||
    !exact(schedule,['timezone','startHour','endHour','weekdayWeights'])||
    !exact(shortcuts,['peek','toggle'])||Object.values(shortcuts).some(key=>typeof key!=='string')||
    !exact(a,['enabled','alerts','warnAhead','reserve','maxWorkers','whenFast','whenSpent','allowSwitch','allowed','handoff','clients'])||
    ![a.enabled,a.alerts,a.allowSwitch].every(v=>typeof v==='boolean')||
    !number(a.warnAhead,1,20)||!number(a.reserve,0,50)||!number(a.maxWorkers,1,8)||
    !['slow','pause','continue'].includes(a.whenFast)||!['pause','solo'].includes(a.whenSpent)||
    !handoffSettings.includes(a.handoff)||
    !subset(a.allowed,providers)||a.enabled&&!a.allowed.length||!subset(a.clients,clients))return null;
 try{return Setup.validate(value)}catch{return null}
}
function publicInfo(source,providers){
 const known=key=>clients.filter(k=>Array.isArray(source[key])&&source[key].includes(k));
 const finite=v=>Number.isFinite(v)?v:null;
 const limit=v=>v?{left:finite(v.left),observedAt:finite(v.observedAt),resetAt:finite(v.resetAt)}:null;
 const report=source.report,accounts=[];
 for(const name of providers){
  const a=report?.accounts?.find(row=>row?.name===name);if(!a)continue;
  accounts.push({name,state:a.state==='ready'?'ready':'unavailable',estimated:a.estimated===true,
   ...Object.fromEntries(['observedAt','weekLeft','resetAt','todayLeft','budget','dayEnds','delta'].map(k=>[k,finite(a[k])])),
   session:limit(a.session),fable:limit(a.fable)});
 }
 return {detected:known('detected'),connected:known('connected'),changed:known('changed'),
  publishError:!!source.publishError,disconnected:!!source.disconnected,warning:!!source.warning,
  report:{version:1,updatedAt:finite(report?.updatedAt),accounts}};
}
function create({settings,agentInfo,apply,editing,check,refresh,windowControl}){
 let writing=false,checking=null;
 async function run(action,data){
  if(action==='window'&&windowControl){
   if(editing()||writing)return failure(409,'editing');
   const result=await windowControl(data);
   return result?ok(result):failure(409,'view');
  }
  if(action==='settings'){
   if(!exact(data,[]))return invalid();
   const stored=settings(),current=publicSettings(stored);
   return ok({settings:current,revision:revision(current),platform:process.platform==='darwin'?'darwin':'win32',
    agentInfo:publicInfo(agentInfo(),current.providers)});
  }
  if(action==='save'){
   if(!exact(data,['settings','revision'])||typeof data.revision!=='string')return invalid();
   const stored=settings(),next=validate(data.settings);if(!next)return invalid();
   if(writing||editing())return failure(409,'editing');
   const current=publicSettings(stored);
   if(revision(current)!==data.revision)return failure(409,'conflict');
   // The desktop implementation validates and persists synchronously before
   // yielding. A revoked or stale request must never be queued to run later.
   writing=true;
   try{
    const changedLinks=['enabled','clients','alerts'].some(k=>JSON.stringify(next.agents[k])!==JSON.stringify(current.agents[k]));
    await apply(next,{changedLinks});
    return ok({saved:true});
   }catch(error){
    return failure(422,saveErrors.includes(error?.code)?error.code:'save');
   }finally{writing=false}
  }
  if(action==='check'){
   if(!exact(data,['name','connect'])||!Setup.names.includes(data.name)||typeof data.connect!=='boolean')return invalid();
   const state=await check(data.name,data.connect);
   return ok({state:states.includes(state)?state:'failed'});
  }
  if(action==='refresh'){
   if(!exact(data,[]))return invalid();
   if(!checking)checking=(async()=>{
    const result=await refresh();
    if(!Array.isArray(result?.failed))return failure(409,'interrupted');
    return ok({failed:Setup.names.filter(n=>result.failed.includes(n))});
   })().finally(()=>{checking=null});
   return checking;
  }
  return invalid();
 }
 return {run};
}

// Only authenticated same-origin JSON requests reach this reader. Approval
// can change during an upload or while waiting for a collector to finish.
function handle({req,reply,approved,controls,action}){
 if(req.method!=='POST')return reply(405,'Use POST.');
 if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']||''))return reply(415,'Use JSON.');
 const chunks=[];let length=0;
 req.on('data',chunk=>{
  length+=chunk.length;
  if(length<=16384)chunks.push(chunk);
  else if(length-chunk.length<=16384)reply(413,'Settings request too large.');
 });
 req.on('end',async()=>{
  if(length>16384||req.aborted)return;
  if(!approved())return reply(403,'Controls unavailable.');
  let data;
  try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{return reply(400,'Invalid JSON.')}
  try{
   const result=await controls.run(action,data);
   if(!approved())return reply(403,'Controls unavailable.');
   reply(result.status,JSON.stringify(result.body),'application/json; charset=utf-8');
  }catch{reply(503,'Pacer could not complete that request.')}
 });
}
module.exports={create,handle};
