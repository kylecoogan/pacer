'use strict';
// Team mode in the desktop app: the team settings the Settings page edits, and the snapshot the app sends after
// readings. With team mode off it makes no network call and changes nothing else.
// Sending never blocks the main process: the token is read from the secure store once, asynchronously, and then
// kept in memory. A send waits a few seconds for the rest of the reading round, and starts at most once a
// minute. A network failure is logged quietly and tried again at a later reading; it never affects pacing.
// A refusal (the token, the member name or the snapshot) stops the sends and shows a problem in Settings until
// the team settings are saved again. A refusal because this computer's clock is ahead also shows a problem, but the
// sends go on at the usual pace, and the problem clears when one succeeds.
//
// const share = sharer({ home, platform, fetch, log, interval, settle });
// share.view()                       // { enabled, server, member, hasToken, problem } for Settings. Never the token.
// share.applying(applyRest, { node, cli })  // → async (value, { team }) that checks the team input, saves the
//                                    // other settings with applyRest, then the team settings
// await share.apply(input, { node, cli })  // input { enabled, server, member, token? }; no token keeps the saved one
// share.reading(source, now)         // after a reading. source(now) → { report, history }, called only when a
//                                    // send starts. Returns the send's promise, or null when none starts.
// snapshot({ report, history })      // the body that is sent
const os=require('node:os'),fs=require('node:fs');
const {team,buildSnapshot,installCommand}=require('./team.cjs');
const {client}=require('./sync-client.cjs');
const {memberName,checkServer}=require('./team-rules.cjs');
const sendInterval=60000,settleTime=5000;
// Server answers that repeat until the member changes the team settings.
const refusals=['refused','unknown_member','invalid'];
// The full agent report for every provider Pacer reads (agent-bridge full()), with the preferences and the
// handoff setting inside it, and the daily history. History is trimmed, oldest days first, until the body fits
// the 64 KB limit.
function snapshot({report,history=[]}){
 let kept=[...history].sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
 for(;;){
  try{return buildSnapshot({report,history:kept})}
  catch(error){if(!kept.length||error.code!=='too_large')throw error;kept=kept.slice(Math.ceil(kept.length/8))}
 }
}
function failure(message){const e=Error(message);e.userMessage=message;return e}
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function sharer({home=os.homedir(),platform=process.platform,fetch=globalThis.fetch,log=()=>{},interval=sendInterval,settle=settleTime,secrets}={}){
 const t=team({home,platform}),store=secrets||t.token;
 // generation changes with every saved change, so a send started before it is dropped.
 let settings=t.readSettings(),token=null,lastAttempt=-Infinity,sending=null,latest=null,problem='',stopped=false,generation=0;
 const view=()=>({enabled:!!settings?.enabled,server:settings?.server||'',member:settings?.member||'',hasToken:fs.existsSync(t.files.token),problem});
 // The team input, checked. Throws a message for Settings when it cannot be saved.
 function check(input){
  const enabled=input?.enabled===true,secret=typeof input?.token==='string'?input.token.trim():'';
  let server=null,member=null;
  try{server=checkServer(String(input?.server||'').trim())}catch(e){if(enabled)throw failure(e.message)}
  try{member=memberName(input?.member)}catch(e){if(enabled)throw failure(e.message)}
  if(enabled&&!secret&&!view().hasToken)throw failure('Enter your member token.');
  return {enabled,secret,server,member};
 }
 async function apply(input,{node,cli}={}){
  const {enabled,secret,server,member}=check(input);
  const before=settings;
  if(secret){
   try{await store.saveAsync(secret)}
   catch(e){throw failure(e.code==='unsupported'||e.code==='secure_store'?e.message:'Enter the member token exactly as issued.')}
   token=secret;
  }
  // Turning team mode off without a usable address keeps the saved address, switched off.
  if(server&&member)settings=t.saveSettings({enabled,server,member});
  else if(before)settings=t.saveSettings({...before,enabled:false});
  generation++;problem='';stopped=false;
  if(enabled||before?.enabled){
   // On: install or update the command team commands need. Off: remove it unless agent access still uses it.
   try{installCommand({enabled,home,node,cli})}
   catch{
    settings=before?t.saveSettings(before):settings&&t.saveSettings({...settings,enabled:false});
    throw failure('Pacer couldn’t set up the pacer command for team mode. Check your profile folder and try again.');
   }
  }
  if(!enabled)lastAttempt=-Infinity;
  return view();
 }
 // The other settings are saved first, so a failure there leaves team mode, its token and the command as they were.
 function applying(applyRest,command){
  return async(value,options)=>{
   if(options?.team)check(options.team);
   await applyRest(value,options);
   if(options?.team)await apply(options.team,command);
  };
 }
 function reading(source,now=Date.now()){
  latest=source;
  // A time before the last attempt means the clock was set back, so that attempt says nothing about the pace.
  if(!settings?.enabled||stopped||sending||now>=lastAttempt&&now-lastAttempt<interval)return null;
  lastAttempt=now;
  const started=generation,current=()=>started===generation&&settings?.enabled;
  sending=(async()=>{
   try{
    // Let the other providers' readings of this round arrive first.
    if(settle)await delay(settle);
    if(!current())return false;
    const at=now+settle,body=snapshot(latest(at));
    if(token===null){const saved=await store.readAsync();token??=saved}
    if(!current())return false;
    if(!token){log('Team mode is on, but no member token is saved.');return false}
    const {server,member}=settings;
    await client({server,token,fetch}).sendSnapshot(member,body);
    if(current())problem='';
    return true;
   }catch(error){
    if(refusals.includes(error.code)&&current()){
     stopped=true;problem=error.message+' Pacer stopped sending until you save the team settings again.';
     log('The team server refused the snapshot ('+error.code+'). Pacer stops sending until the team settings change.');
    }else{
     if(error.code==='clock_ahead'&&current())problem=error.message+' Pacer keeps trying, and this message goes away once a send succeeds.';
     log('The team snapshot was not sent ('+(error.code||'error')+'). Pacer tries again at a later reading.');
    }
    return false;
   }finally{sending=null}
  })();
  return sending;
 }
 return {view,apply,applying,reading};
}
module.exports={sharer,snapshot,sendInterval};
