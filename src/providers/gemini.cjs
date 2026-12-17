'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFile,spawn}=require('node:child_process');
const P=require('../pace/pacing.js'),Budget=require('../pace/budget-display.js');
function binary(){
 const win=process.platform==='win32',file=win?'agy.exe':'agy';
 const dirs=win?[path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local'),'agy','bin')]:
  [path.join(os.homedir(),'.local','bin'),'/opt/homebrew/bin','/usr/local/bin'];
 for(const dir of [...dirs,...(process.env.PATH||'').split(path.delimiter)]){
  if(!path.isAbsolute(dir))continue;
  const candidate=path.join(dir,file);
  try{fs.accessSync(candidate,fs.constants.X_OK);if(fs.statSync(candidate).isFile())return candidate}catch{}
 }
 return null;
}
function environment(){
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/API_KEY|TOKEN|PASSWORD|SECRET|CREDENTIAL|ELECTRON_RUN_AS_NODE/i.test(key)));
 return {cwd:os.homedir(),env};
}
async function login(){
 const file=binary();if(!file)return false;
 const child=process.platform==='darwin'?spawn('/usr/bin/osascript',['-e','on run argv','-e','tell application "Terminal" to do script (quoted form of (item 1 of argv) & " login")','-e','end run',file],environment()):spawn(file,['login'],{...environment(),detached:true,stdio:'ignore',windowsHide:false});
 return new Promise(resolve=>{child.once('error',()=>resolve(false));child.once('spawn',()=>{child.unref();resolve(true)});});
}
function usage(){
 const file=binary();if(!file)throw Error('Not installed');
 return new Promise((resolve,reject)=>execFile(file,['usage','--json'],{...environment(),windowsHide:true,timeout:25000,maxBuffer:1024*1024},(error,out,err)=>{
  if(error)return reject(Error(/sign in|login|not authenticated/i.test(out+err)?'Please sign in':'Usage check failed'));
  try{resolve(JSON.parse(out))}catch{reject(Error('Unsupported quota response'))}
 }));
}
function parse(payload,now){
 if(payload?.status!=null&&payload.status!=='SUCCESS'||payload?.command&&payload.command.name!=='usage')throw Error('Not a successful usage report');
 const groups=payload?.command?.data?.groups??payload?.groups;
 if(!Array.isArray(groups))throw Error('Missing quota groups');
 const matches=groups.filter(g=>/^gemini\b/i.test(g?.name)&&Array.isArray(g.buckets));
 const group=matches.find(g=>/^gemini( models)?$/i.test(g.name))??(matches.length===1?matches[0]:null);
 if(!group)throw Error('No unambiguous Gemini group');
 const rows=[];
 for(const [window,slot,hours] of [['weekly','seven_day',168],['5h','five_hour',5]]){
  const selected=group.buckets.filter(b=>b?.window===window&&b.disabled!==true&&b.enabled!==false);
  const b=selected.length===1?selected[0]:null;
  const left=b?.remaining_fraction??b?.remainingFraction,reset=b?.reset_time??b?.resetTime;
  const end=Date.parse(reset),start=end-hours*3600000;
  if(!Number.isFinite(left)||left<0||left>1||typeof reset!=='string'||!/(Z|[+-]\d\d:\d\d)$/.test(reset)||!(start<=now&&now<end)){
   if(slot==='seven_day')throw Error('Missing valid Gemini weekly quota');
   continue;
  }
  rows.push({limitId:'gemini',slot,source:'Google Antigravity CLI usage',observedAt:new Date(now).toISOString(),usedPercent:Number(((1-left)*100).toFixed(6)),startInferred:true,startAt:new Date(start).toISOString(),resetAt:new Date(end).toISOString()});
 }
 return rows;
}
function project(rows,now,history){
 const settings={timezone:'UTC',startHour:0,endHour:24};
 const observations=[...history,...rows].filter(r=>rows.some(o=>P.key(o)===P.key(r))).slice(-5000);
 const windows=rows.map(row=>{
  const samples=observations.filter(o=>o.slot===row.slot);
  const pace=P.analyze(samples,now,settings);
  const budget=row.slot==='seven_day'?Budget.display(pace,{history:samples,allocations:Budget.recordAllocations(samples,settings)}):null;
  return {slot:row.slot,resetAt:row.resetAt,numeric:true,remaining:pace.remaining,pace,budget};
 });
 return {settings,observations,windows,sourceMode:'Google Antigravity CLI',source:{lastReceivedAt:rows[0].observedAt},access:{numeric:true}};
}
function create({run=usage,now=Date.now}={}){
 let cache,until=0,pending,history=[];
 async function read(force=false){
  if(pending)return pending;
  if(!force&&now()<until)return cache;
  pending=(async()=>{
   try{
    const result=await run(),at=now();
    cache=project(parse(result,at),at,history);history=cache.observations;
    until=Math.min(at+300000,...cache.windows.map(w=>Date.parse(w.resetAt)));
   }catch(error){
    const signin=/sign in/i.test(error.message);
    cache={error:signin?'Sign in to Google through Antigravity in Settings.':error.message==='Not installed'?'Install Antigravity CLI in Settings.':'Gemini did not report a usable weekly quota. Check your Google sign-in and CLI version.',actionRequired:signin?'sign-in':undefined};
    until=now()+60000;
   }
   return cache;
  })();
  try{return await pending}finally{pending=null}
 }
 return {read};
}
module.exports={binary,login,create,parse};
