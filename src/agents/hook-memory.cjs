'use strict';
// What the prompt hook has already told each session, so the same choice is offered once and again only after a
// real change. It keeps a one-way code of the session id, a short key for the choice and five numbers. It never
// keeps the prompt that arrives with the session id.
//
// session(stream)                    // the session id from the hook's input, or null
// news(file, session, answer, now)   // true when this session has not been told; remembers it
const fs=require('node:fs'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto');
const name='hook-seen.local.json',day=86400000,maxInput=8*1024*1024;
// A reset can be reported a few minutes differently each time. A smaller move in usage is the same situation.
const sameTime=15*60000,samePoints=5;
function session(stream,wait=500){
 if(stream.isTTY)return Promise.resolve(null);
 return new Promise(resolve=>{
  const parts=[];let size=0;
  const done=ok=>{
   clearTimeout(timer);stream.destroy();
   let id=null;
   try{if(ok)id=JSON.parse(Buffer.concat(parts).toString('utf8'))?.session_id}catch{}
   resolve(typeof id==='string'&&id?id:null);
  };
  const timer=setTimeout(done,wait,false);
  stream.on('data',part=>{size+=part.length;if(size>maxInput)done(false);else parts.push(part)});
  stream.on('end',()=>done(true));stream.on('error',()=>done(false));
 });
}
function read(file){
 try{
  const stat=fs.lstatSync(file);
  if(!stat.isFile()||stat.size>1024*1024)return [];
  const value=JSON.parse(fs.readFileSync(file,'utf8'));
  return value?.version===1&&Array.isArray(value.sessions)?value.sessions.filter(s=>typeof s?.id==='string'&&Number.isFinite(s.at)&&Array.isArray(s.seen)):[];
 }catch{return []}
}
function situation(answer){
 const p=answer.providers.find(x=>x.name===answer.provider),number=n=>Number.isFinite(n)?n:null;
 return {key:[p.name,p.state,...p.reasons,answer.suggestion.option,...answer.options.map(o=>o.id+(o.provider??''))].join(' '),
  week:number(p.weekLeft),ahead:number(p.aheadBy),reset:Date.parse(p.resetAt)||null,day:Date.parse(p.dayEnds)||null};
}
const near=(a,b,by)=>a===b||a!==null&&b!==null&&Math.abs(a-b)<by;
const same=(a,b)=>a?.key===b.key&&near(a.week,b.week,samePoints)&&near(a.ahead,b.ahead,samePoints)&&near(a.reset,b.reset,sameTime)&&near(a.day,b.day,sameTime);
function news(file,sessionId,answer,now=Date.now()){
 if(!sessionId)return true;
 const id=createHash('sha256').update(sessionId).digest('hex').slice(0,24),current=situation(answer);
 const sessions=read(file).filter(s=>now-s.at<8*day&&s.at<=now),mine=sessions.find(s=>s.id===id);
 if(mine?.seen.some(s=>same(s,current)))return false;
 const seen=[...(mine?.seen??[]).filter(s=>s?.key!==current.key),current].slice(-12);
 const tmp=file+'.'+randomUUID()+'.tmp';
 // Nothing here may hide the message: if it cannot be saved, the session is told once more.
 try{
  fs.writeFileSync(tmp,JSON.stringify({version:1,sessions:[...sessions.filter(s=>s!==mine).slice(-199),{id,at:now,seen}]}),{flag:'wx',mode:0o600});
  fs.renameSync(tmp,file);
 }catch{}finally{try{fs.unlinkSync(tmp)}catch{}}
 return true;
}
module.exports={session,news,name};
