'use strict';
// Usage screens sometimes leave out the session or Fable limit, and checks sometimes fail. The memory keeps each
// provider's latest limits and last good reading, and puts them back into a report that lacks them. Each keeps
// its own value and time, so an earlier limit never counts as newer than it is: agent-advice.cjs uses a value for
// 15 minutes, and a limit at 0 until its reset. Only a newer provider observation or the limit's own reset can
// supersede it.
//
// An expired sign-in stays in force until a newer successful reading, whatever the checks in between say. Another
// account can be signed in after that, so a limit from before counts only while the weekly reset is the same and no
// sign-in failure came between. A limit at 0 always blocks until its reset. Providers do not say which account they
// read: two accounts with the same weekly reset and no sign-in failure between them cannot be told apart.
//
// The memory is shared by the local agent report and the team snapshot, covers every provider Pacer reads whatever
// the agent-access setting, and is saved in its own small file so the rules also hold after a restart. The file
// holds only provider names, limit numbers and times.
//
// const limits = limitMemory({ file, seed });  // file: where the memory is saved; seed: an older saved report
//                                               // (the agent report), read once for providers the file lacks
// limits.carry(accounts, now)                   // fills omitted limits in place, remembers them, returns accounts
// limits.forgetPlan()                           // the schedule changed: earlier daily budgets no longer count
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const maxBytes=32768;
// Screens show resets to the minute, and the same reset can round to either side.
const resetRounding=2*60000;
const number=v=>Number.isSafeInteger(v)?v:null;
const limit=v=>v&&typeof v==='object'?{left:amount(v.left),observedAt:number(v.observedAt),resetAt:number(v.resetAt),week:number(v.week)}:null;
const amount=v=>typeof v==='number'&&Number.isFinite(v)?v:null;
const reading=v=>v&&typeof v==='object'&&number(v.observedAt)!==null?{observedAt:v.observedAt,weekLeft:amount(v.weekLeft),resetAt:number(v.resetAt),
 todayLeft:amount(v.todayLeft),budget:amount(v.budget),dayEnds:number(v.dayEnds),estimated:v.estimated===true,delta:amount(v.delta)}:null;
// week: the weekly reset when the limit was read. signedOut: when the sign-in was first found expired.
const entry=a=>({name:a.name,session:limit(a.session),fable:limit(a.fable),last:reading(a.last),
 ...(number(a.signedOut)===null?{}:{signedOut:a.signedOut})});
const weeks=item=>[item.resetAt,item.last?.resetAt].filter(Number.isSafeInteger);
function sameWeek(limit,item){
 const current=weeks(item);
 return limit.week!=null&&current.length>0&&current.every(reset=>Math.abs(reset-limit.week)<=resetRounding);
}
// When the sign-in was first found expired, or null once a newer successful reading came.
function signedOut(item,old,now){
 const read=Math.max(...[item.last?.observedAt,item.state==='ready'?item.observedAt:null].filter(at=>Number.isSafeInteger(at)&&at<=now),0);
 // A time after now is from before the clock was set back.
 const since=old?.signedOut==null?null:Math.min(old.signedOut,now);
 if(since!==null&&read<=since)return since;
 return item.state==='signin'?Math.max(Math.min(item.attempt?.at??now,now),read):null;
}
function accounts(file){
 try{
  if(file&&fs.lstatSync(file).isFile()&&fs.statSync(file).size<=maxBytes){
   const data=JSON.parse(fs.readFileSync(file,'utf8'));
   if(data.version===1&&Array.isArray(data.accounts))return data.accounts.filter(a=>typeof a?.name==='string').map(entry);
  }
 }catch{}
 return [];
}
function limitMemory({file=null,seed=null}={}){
 let prior=null,written=null;
 function load(){
  const own=accounts(file),names=new Set(own.map(a=>a.name));
  written=JSON.stringify({version:1,accounts:own});
  return [...own,...accounts(seed).filter(a=>!names.has(a.name))];
 }
 function save(){
  if(!file)return;
  const text=JSON.stringify({version:1,accounts:prior});
  if(text===written||Buffer.byteLength(text)>maxBytes)return;
  const tmp=file+'.'+randomUUID()+'.tmp';
  try{
   fs.mkdirSync(path.dirname(file),{recursive:true});
   fs.writeFileSync(tmp,text,{flag:'wx',mode:0o600});fs.renameSync(tmp,file);
   written=text;
  }catch{}finally{try{fs.unlinkSync(tmp)}catch{}}
 }
 function carry(list,now){
  prior??=load();
  const next=[];
  for(const item of list){
   const old=prior.find(p=>p?.name===item.name),since=signedOut(item,old,now),signedInAgain=old?.signedOut!=null&&since===null;
   if(since!==null)item.state='signin';
   if(old?.last&&old.last.observedAt<=now&&!(item.last?.observedAt>=old.last.observedAt))item.last=old.last;
   const kept={name:item.name,last:item.last,signedOut:since};
   for(const kind of ['session','fable']){
    if(item[kind])kept[kind]={...item[kind],week:weeks(item)[0]};
    const limit=old?.[kind],incoming=item[kind];
    if(!Number.isSafeInteger(limit?.resetAt)||limit.resetAt<=now||limit.resetAt-now>8*86400000||
       !Number.isSafeInteger(limit.observedAt)||limit.observedAt>now)continue;
    if(incoming?.left!=null&&incoming.observedAt>=limit.observedAt&&
       (incoming.observedAt>limit.observedAt||limit.left!==0||incoming.left===0))continue;
    const counts=limit.left===0||sameWeek(limit,item)&&!(signedInAgain&&limit.observedAt<=old.signedOut);
    item[kind]={left:counts?limit.left:null,observedAt:limit.observedAt,resetAt:limit.resetAt};
    kept[kind]={...item[kind],week:limit.week};
   }
   next.push(entry(kept));
  }
  const names=new Set(list.map(a=>a.name));
  prior=[...prior.filter(p=>!names.has(p?.name)),...next];
  save();
  return list;
 }
 function forgetPlan(){
  prior??=load();
  if(!prior.some(p=>p.last&&p.last.todayLeft!==null))return;
  for(const {last} of prior)if(last)Object.assign(last,{todayLeft:null,budget:null,dayEnds:null,estimated:false,delta:null});
  save();
 }
 return {carry,forgetPlan};
}
module.exports={limitMemory};
