'use strict';
// Team mode in the desktop app: the team settings the Settings page edits, and the snapshot the app sends after
// each reading. With team mode off it makes no network call and changes nothing else.
// Sending never blocks the main process: the token is read from the secure store once, asynchronously, and then
// kept in memory. A failed send is logged quietly and tried again at a later reading; it never affects pacing.
//
// const share = sharer({ home, platform, fetch, log, interval });
// share.view()                       // { enabled, server, member, hasToken } for Settings. Never the token.
// await share.apply(input, { node, cli })  // input { enabled, server, member, token? }; no token keeps the saved one
// share.reading(source, now)         // after a reading. source(now) → { settings, dashboard, history }, called
//                                    // only when a send is due. Returns the send's promise, or null when none starts.
// snapshot({ settings, dashboard, history, now })   // the body that is sent
const os=require('node:os'),fs=require('node:fs');
const {team,buildSnapshot,installCommand,memberName}=require('./team.cjs');
const {client,checkServer}=require('./sync-client.cjs');
const {report}=require('../agents/agent-export.cjs');
const sendInterval=60000;
// The full agent report for every provider Pacer reads, whatever the agent-access setting and allow-list, the
// preferences (with the handoff setting) inside it, and the daily history. History is trimmed, oldest days
// first, until the body fits the 64 KB limit.
function snapshot({settings,dashboard,history=[],now=Date.now()}){
 const data=report(dashboard.filter(d=>settings.providers.includes(d.name)),settings.agents,now);
 let kept=[...history].sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
 for(;;){
  try{return buildSnapshot({report:data,history:kept})}
  catch(error){if(!kept.length||!/64 KB/.test(error.message))throw error;kept=kept.slice(Math.ceil(kept.length/8))}
 }
}
function failure(message){const e=Error(message);e.userMessage=message;return e}
function sharer({home=os.homedir(),platform=process.platform,fetch=globalThis.fetch,log=()=>{},interval=sendInterval}={}){
 const t=team({home,platform});
 let settings=t.readSettings(),token=null,lastAttempt=-Infinity,sending=null;
 const view=()=>({enabled:!!settings?.enabled,server:settings?.server||'',member:settings?.member||'',hasToken:fs.existsSync(t.files.token)});
 async function apply(input,{node,cli}={}){
  const enabled=input?.enabled===true,secret=typeof input?.token==='string'?input.token.trim():'';
  let server=null,member=null;
  try{server=checkServer(String(input?.server||'').trim())}catch(e){if(enabled)throw failure(e.message)}
  try{member=memberName(input?.member)}catch(e){if(enabled)throw failure(e.message)}
  if(enabled&&!secret&&!view().hasToken)throw failure('Enter your member token.');
  const before=settings;
  if(secret){
   try{await t.token.saveAsync(secret)}
   catch(e){throw failure(e.code==='unsupported'||e.code==='secure_store'?e.message:'Enter the member token exactly as issued.')}
   token=secret;
  }
  // Turning team mode off without a usable address keeps the saved address, switched off.
  if(server&&member)settings=t.saveSettings({enabled,server,member});
  else if(before)settings=t.saveSettings({...before,enabled:false});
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
 function reading(source,now=Date.now()){
  if(!settings?.enabled||sending||now-lastAttempt<interval)return null;
  lastAttempt=now;
  const {server,member}=settings;
  sending=(async()=>{
   try{
    const body=snapshot({...source(now),now});
    if(token===null)token=await t.token.readAsync();
    if(!token){log('Team mode is on, but no member token is saved.');return false}
    await client({server,token,fetch}).sendSnapshot(member,body);
    return true;
   }catch(error){
    log('The team snapshot was not sent ('+(error.code||'error')+'). Pacer tries again at a later reading.');
    return false;
   }finally{sending=null}
  })();
  return sending;
 }
 return {view,apply,reading};
}
module.exports={sharer,snapshot,sendInterval};
