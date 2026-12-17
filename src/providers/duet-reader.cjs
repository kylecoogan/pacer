'use strict';
const fs=require('node:fs'),path=require('node:path'),{execFile}=require('node:child_process');
const Credit=require('./duet-credit.cjs');
const end=Date.parse(Credit.expiresAt);
function windowsRead(){
 return new Promise(resolve=>{
  execFile(path.join(__dirname,'..','ClaudeDuetRead.exe'),[],{timeout:6500,windowsHide:true,maxBuffer:384,encoding:'utf8'},(error,out)=>{
   if(error)return resolve({kind:'unknown'});
   const text=out.trim();
   if(['absent','closed','unknown'].includes(text))return resolve({kind:text});
   if(!/^read \d{1,5} \d{1,5} [0-6] \d{1,2} \d{1,2}$/.test(text))return resolve({kind:'unknown'});
   const [,usedCents,limitCents,day,hour,minute]=text.split(' ').map(Number);
   resolve({kind:'read',usedCents,limitCents,day,hour,minute});
  });
 });
}
function fromUsage(input,at){
 if(input?.kind!=='read')return null;
 const {day,hour,minute,usedCents,limitCents}=input;
 if(![day,hour,minute,usedCents,limitCents].every(Number.isInteger)||day<0||day>6||hour<0||hour>23||minute<0||minute>59)return null;
 const date=new Date(at);
 date.setDate(date.getDate()+(7+day-date.getDay())%7);
 date.setHours(hour,minute,0,0);
 if(date.getTime()<=at)date.setDate(date.getDate()+7);
 if(date.getDay()!==day||date.getHours()!==hour||date.getMinutes()!==minute)return null;
 try{return Credit.observe({usedCents,limitCents,observedAt:new Date(at).toISOString(),resetAt:date.toISOString()},at)}
 catch{return null}
}
function disk(file){
 return {
  load(){
   try{
    if(!file||!fs.lstatSync(file).isFile()||fs.statSync(file).size>1024)return null;
    return JSON.parse(fs.readFileSync(file,'utf8'));
   }catch{return null}
  },
  save(value){
   if(!file)return;
   if(!value){try{fs.unlinkSync(file)}catch(e){if(e.code!=='ENOENT')throw e}return}
   const tmp=file+'.next';
   fs.writeFileSync(tmp,JSON.stringify(value),{mode:0o600});
   fs.renameSync(tmp,file);
  }
 };
}
// A passive accessibility read only sees what Claude Desktop shows. An open
// but unchanged screen is not evidence that Claude fetched a fresh balance.
function create({file,load=disk(file).load,save=disk(file).save,enabled,changed=()=>{},read=windowsRead,now=Date.now}){
 let last=load(),seen=false,busy=null,version=0,next=0,stopped=false;
 if(last&&!Credit.view(last,now()))last=null;
 const active=()=>!stopped&&enabled()&&now()<end;
 function view(){
  if(!active())return null;
  const value=Credit.view(last,now());
  if(value?.status==='fresh'&&!seen)value.status='stale';
  return value;
 }
 function store(value){last=value;try{save(value)}catch{/* live reading remains available */}}
 function stopReading(){
  version++;next=0;seen=false;
  if(last){store(null);changed()}
 }
 async function poll(force=false){
  if(stopped)return;
  if(!active()){stopReading();return}
  if(busy)return busy;
  if(!force&&now()<next)return;
  next=now()+14000;
  const ticket=version;
  busy=Promise.resolve().then(()=>read()).catch(()=>({kind:'unknown'})).then(input=>{
   if(ticket!==version||stopped)return;
   if(!active()){stopReading();return}
   const before=JSON.stringify(view());
   const at=now(),value=fromUsage(input,at);
   if(input?.kind==='absent'){seen=false;if(last)store(null)}
   else if(!value)seen=false;
   else{
    seen=true;
    const unchanged=last&&last.remainingCents===value.remainingCents&&last.limitCents===value.limitCents;
    const sameClock=last&&new Date(last.resetAt).getDay()===input.day&&new Date(last.resetAt).getHours()===input.hour&&new Date(last.resetAt).getMinutes()===input.minute;
    if(!unchanged||!sameClock)store(value);
   }
   if(before!==JSON.stringify(view()))changed();
  }).finally(()=>{busy=null});
  return busy;
 }
 return {view,poll,dispose(){stopped=true;version++}};
}
module.exports={create,fromUsage,windowsRead};
