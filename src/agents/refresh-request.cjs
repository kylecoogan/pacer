'use strict';
// How the pacer command gets a new reading without a person: it leaves a small request file, and the running app
// reads usage again and answers. Nobody starts an app. Both files hold only provider names, a state and a time.
//
// ask({ dir, providers })        // command: leaves a request; returns its time, or null when nothing can be written
// answered(dir, at, now)         // command: 'checking' or 'done' for a request made at that time, or null
// listener({ dir, enabled, renew }).tick()   // app: call about twice a second; renew(name) reads one provider
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{randomUUID}=require('node:crypto');
const {names}=require('./agent-advice.cjs');
const requestName='pacer-refresh-request.local.json',answerName='refresh-answer.local.json';
// A request is for now: an app that starts later ignores it. One provider is read for agents at most once a minute.
const current=30000,gap=60000;
function read(file){
 try{
  const stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.size>1024)return null;
  const value=JSON.parse(fs.readFileSync(file,'utf8'));
  return value?.version===1&&Number.isSafeInteger(value.at)?value:null;
 }catch{return null}
}
function write(file,value){
 const tmp=file+'.'+randomUUID()+'.tmp';
 try{fs.writeFileSync(tmp,JSON.stringify({version:1,...value}),{flag:'wx',mode:0o600});fs.renameSync(tmp,file);return true}
 catch{return false}finally{try{fs.unlinkSync(tmp)}catch{}}
}
// Some agents may not write to the home folder. Their sandbox usually allows the temporary folder.
const places=(dir,tmp)=>[dir,tmp].map(folder=>path.join(folder,requestName));
const wanted=value=>Array.isArray(value?.providers)?names.filter(n=>value.providers.includes(n)):[];
function ask({dir,tmp=os.tmpdir(),providers,now=Date.now()}){
 for(const file of places(dir,tmp)){
  // Keep the providers another agent asked for a moment ago.
  const waiting=read(file),both=waiting&&now-waiting.at<current?[...wanted(waiting),...providers]:providers;
  if(write(file,{at:now,providers:wanted({providers:both})}))return now;
 }
 return null;
}
// An answer from later than now was written before the clock was set back.
function answered(dir,at,now=Infinity){
 const value=read(path.join(dir,answerName));
 return value&&value.at>=at&&value.at<=now&&['checking','done'].includes(value.state)?value.state:null;
}
function listener({dir,tmp=os.tmpdir(),enabled,renew,now=Date.now}){
 const finished=new Map(),busy=new Map();
 let latest=0;
 function one(name){
  if(busy.has(name))return busy.get(name);
  const since=now()-(finished.get(name)??-Infinity);
  if(since>=0&&since<gap)return null;
  const job=Promise.resolve().then(()=>renew(name)).catch(()=>{}).finally(()=>{busy.delete(name);finished.set(name,now())});
  busy.set(name,job);
  return job;
 }
 async function tick(){
  if(!enabled())return;
  if(latest>now())latest=0;
  const jobs=[];
  let at=0;
  for(const file of places(dir,tmp)){
   const request=read(file);
   if(!request)continue;
   try{fs.unlinkSync(file)}catch{}
   if(request.at<=latest||request.at>now()||now()-request.at>current)continue;
   at=Math.max(at,request.at);
   jobs.push(...wanted(request).map(one));
  }
  if(!at)return;
  latest=at;
  const reply=state=>{if(latest===at)write(path.join(dir,answerName),{at,state})};
  reply('checking');
  await Promise.all(jobs);
  reply('done');
 }
 return {tick};
}
module.exports={ask,answered,listener};
