'use strict';
// Pacer team mode: the one interface the desktop app and the `pacer` command share. Use only these exports.
//
// Where things live (all under <home>/.pacer, the folder the app and the CLI already share):
//   team.local.json         Team settings: { version: 1, enabled, server, member }. Off unless enabled is true.
//                           `server` is the sync server's https address; `member` is the registered member name.
//   team-token.local.dpapi  The member token, encrypted with Windows DPAPI for the current user
//                           (see token-store.cjs). Save, read and clear it only through `token`.
//   team-cache.local.json   The last team data fetched, with its time, for offline answers (see team-cache.cjs).
// The handoff setting is not here: it is part of the member's preferences (preferences().handoff in
// agents/agent-advice.cjs), so it travels in their snapshot.
//
// const t = team({ home });             // home defaults to the user's profile folder
// t.readSettings() / t.saveSettings({ enabled, server, member })
// t.token.save(token) / t.token.read() / t.token.clear()   // throws code 'unsupported' off Windows
// await t.token.saveAsync(token) / await t.token.readAsync() // the same without blocking (the desktop app)
// t.cache.read(server) / t.cache.write({ server, fetchedAt, serverTime, members })
// t.connect()                           // a sync client for the saved settings and token; throws code 'not_configured'
// buildSnapshot({ report, history })    // the body to send with client.sendSnapshot(member, snapshot)
// installCommand({ enabled, home, node, cli })  // installs or removes the `pacer` command for team mode
const os=require('node:os'),fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {store}=require('./token-store.cjs');
const {cache,cacheLimit}=require('./team-cache.cjs');
const {client,checkServer}=require('./sync-client.cjs');
const {ageLimit}=require('../agents/agent-advice.cjs');
const snapshotVersion=1,snapshotLimit=64*1024;
const memberPattern=/^[a-z0-9_-]{1,64}$/;
// Member names are case-insensitive on the command line and stored in lowercase.
function memberName(text){
 const name=typeof text==='string'?text.trim().toLowerCase():'';
 if(!memberPattern.test(name))throw Error('Member names use 1 to 64 letters, digits, "_" or "-", with no dots.');
 return name;
}
function notConfigured(message){const e=Error(message);e.code='not_configured';return e}
function team({home=os.homedir(),platform=process.platform}={}){
 const dir=path.join(home,'.pacer');
 const files={settings:path.join(dir,'team.local.json'),token:path.join(dir,'team-token.local.dpapi'),cache:path.join(dir,'team-cache.local.json')};
 const token=store({file:files.token,platform});
 function readSettings(){
  try{
   const stat=fs.lstatSync(files.settings);
   if(!stat.isFile()||stat.size>4096)return null;
   const value=JSON.parse(fs.readFileSync(files.settings,'utf8'));
   if(value?.version!==1)return null;
   return {enabled:value.enabled===true,server:checkServer(value.server),member:memberName(value.member)};
  }catch{return null}
 }
 function saveSettings({enabled,server,member}){
  const next={version:1,enabled:enabled===true,server:checkServer(server),member:memberName(member)};
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const tmp=files.settings+'.'+randomUUID()+'.tmp';
  try{fs.writeFileSync(tmp,JSON.stringify(next,null,2)+'\n',{flag:'wx',mode:0o600});fs.renameSync(tmp,files.settings)}
  finally{try{fs.unlinkSync(tmp)}catch{}}
  return {enabled:next.enabled,server:next.server,member:next.member};
 }
 function connect(){
  const settings=readSettings();
  if(!settings?.enabled)throw notConfigured('Team mode is off. Turn it on in Pacer’s settings with the server address and your member token.');
  const secret=token.read();
  if(!secret)throw notConfigured('No team token is saved. Enter your member token in Pacer’s settings.');
  return {settings,client:client({server:settings.server,token:secret})};
 }
 return {files,readSettings,saveSettings,token,cache:cache({file:files.cache}),connect};
}
// The snapshot body for PUT /v1/snapshots/<member>. `report` is the agent report for every provider Pacer
// reads (agents/agent-export.cjs report()), whose preferences carry the handoff setting; `history` is the
// last 8 days of daily usage. reportedAt is the report's own time, which readers use for staleness.
function buildSnapshot({report,history=[]}){
 if(report?.version!==1||!Number.isSafeInteger(report.updatedAt))throw Error('Build the snapshot from a current agent report.');
 if(!Array.isArray(history))throw Error('History must be a list.');
 const snapshot={version:snapshotVersion,reportedAt:new Date(report.updatedAt).toISOString(),data:{report,history}};
 if(Buffer.byteLength(JSON.stringify(snapshot))>snapshotLimit)throw Object.assign(Error('The snapshot is over 64 KB. Send less history.'),{code:'too_large'});
 return snapshot;
}
// Turning team mode on installs or updates the `pacer` command with everything team commands need,
// whether or not agent access is linked. Turning it off removes the command unless agent access uses it.
function installCommand({enabled,home,node,cli}){
 return require('../agents/agent-links.cjs').linker({home,node,cli}).team(enabled===true);
}
module.exports={team,buildSnapshot,installCommand,memberName,snapshotVersion,staleAfter:ageLimit,cacheLimit};
