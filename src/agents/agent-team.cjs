'use strict';
// `pacer team` and `pacer plan --member`. Advice about a teammate uses the caller's clock and the member's own
// snapshot: their report, preferences, allow-list and handoff setting.
const {plan,handoff,preferences,ageLimit}=require('./agent-advice.cjs');
const {team}=require('../team/team.cjs');
const exits={notConfigured:4,unknownMember:5,unreachable:6,noData:7};
// The server accepts a sender clock up to 5 minutes ahead. Such a snapshot counts as just reported.
const skew=5*60000;
function exit(code,message){const e=Error(message);e.exit=code;return e}
function ago(ms){
 if(!Number.isFinite(ms))return 'never';
 if(ms<=-60000)return 'clock '+Math.floor(-ms/60000)+' min ahead';
 const minutes=Math.floor(Math.max(0,ms)/60000);
 if(minutes<1)return 'just now';
 if(minutes<120)return minutes+' min ago';
 const hours=Math.floor(minutes/60);
 return hours<48?hours+' h ago':Math.floor(hours/24)+' days ago';
}
const iso=ms=>Number.isFinite(ms)?new Date(ms).toISOString():null;
// The team's data from the server, or from the local cache when the server cannot be reached.
async function load(t){
 let connection;
 try{connection=t.connect()}catch(e){throw exit(exits.notConfigured,e.message)}
 const {settings,client}=connection;
 try{
  const data=await client.snapshots(),fetchedAt=Date.now();
  try{t.cache.write({server:settings.server,fetchedAt,serverTime:data.serverTime,members:data.members})}catch{}
  return {settings,source:'server',fetchedAt,members:data.members};
 }catch(e){
  if(e.code==='refused')throw exit(exits.notConfigured,e.message);
  const cached=e.code==='unreachable'?t.cache.read(settings.server):null;
  if(!cached)throw exit(exits.unreachable,e.message+' No team data is cached.');
  return {settings,source:'cache',fetchedAt:cached.fetchedAt,members:cached.members};
 }
}
function describe(entry,now){
 const snapshot=entry?.snapshot,name=String(entry?.name);
 if(!snapshot)return {name,reportedAt:null,age:NaN,stale:true,report:null,at:now,empty:true};
 const reportedAt=Date.parse(snapshot.reportedAt),age=now-reportedAt;
 const report=snapshot.version===1&&snapshot.data?.report?.version===1?snapshot.data.report:null;
 const stale=!(age<=ageLimit&&age>=-skew);
 return {name,reportedAt,age,stale,report,at:age<0&&!stale?reportedAt:now,empty:false};
}
function memberRow(entry,now){
 const m=describe(entry,now);
 // Stale numbers are shown as they were at the member's last update, marked stale.
 const answer=m.empty?null:plan(m.report,{mode:'autonomous'},m.stale&&Number.isFinite(m.reportedAt)?m.reportedAt:m.at);
 return {name:m.name,reportedAt:iso(m.reportedAt),ageSeconds:Number.isFinite(m.age)?Math.round(m.age/1000):null,stale:m.stale,
  handoff:m.empty?null:preferences(m.report?.preferences).handoff,
  providers:(answer?.providers??[]).map(p=>({name:p.name,state:m.stale?'stale':p.state,lastState:p.state,weekLeft:p.weekLeft,
   todayLeft:p.todayLeft,budget:p.budget,resetAt:p.resetAt,session:p.session,fable:p.fable}))};
}
const pct=n=>n==null?'-':Number(n.toFixed(1))+'%';
const when=value=>value?new Date(value).toLocaleString(undefined,{weekday:'short',hour:'numeric',minute:'2-digit',timeZoneName:'short'}):'-';
function table(rows){
 const lines=[['Member','Provider','State','Week left','Today','Resets','Updated']];
 for(const r of rows){
  const updated=r.reportedAt?ago(Date.now()-Date.parse(r.reportedAt)):'never';
  if(!r.providers.length)lines.push([r.name,'-',r.reportedAt?'no usable data':'no data','-','-','-',updated]);
  for(const p of r.providers)lines.push([r.name,p.name,p.state,pct(p.weekLeft),pct(p.todayLeft)+' of '+pct(p.budget),when(p.resetAt),updated]);
 }
 const widths=lines[0].map((_,i)=>Math.max(...lines.map(l=>l[i].length)));
 return lines.map(l=>l.map((c,i)=>c.padEnd(widths[i])).join('  ').trimEnd()).join('\n');
}
function fail(error){
 if(!error.exit)throw error;
 console.error(error.message);
 return error.exit;
}
async function teamCommand(options,{home}={}){
 try{
  const now=Date.now(),data=await load(team({home}));
  const members=data.members.map(entry=>memberRow(entry,now));
  const result={version:1,source:data.source,fetchedAt:iso(data.fetchedAt),ageSeconds:Math.round((now-data.fetchedAt)/1000),members};
  if(options.json)console.log(JSON.stringify(result));
  else{
   console.log(data.source==='cache'?'Offline · team data from '+ago(now-data.fetchedAt)+', cached on this computer':'Team · '+data.settings.server);
   console.log(table(members));
  }
  if(!data.members.some(m=>m?.snapshot))return fail(exit(exits.noData,'No team member has sent data yet.'));
  return 0;
 }catch(error){return fail(error)}
}
async function memberCommand(options,{home}={}){
 try{
  const now=Date.now(),data=await load(team({home}));
  const entry=data.members.find(m=>m?.name===options.member);
  if(!entry)throw data.source==='cache'?exit(exits.unreachable,'The team server could not be reached and the cached team data has no member '+options.member+'.'):
   exit(exits.unknownMember,'No team member is named '+options.member+'.');
  const m=describe(entry,now);
  if(m.empty)throw exit(exits.noData,options.member+' has not sent any team data yet.');
  const {member:_,...advice}=options;
  const result=handoff(m.report,advice,m.at);
  let answer=result.answer;
  if(m.stale)answer={...answer,action:'verify',workers:0,recheckAt:null,reason:'stale-data',
   message:m.age<0?options.member+'’s clock is '+Math.ceil(-m.age/60000)+' min ahead of this computer’s, more than the 5 minutes allowed, so their numbers cannot be dated. Check with them before handing off.':
    options.member+'’s numbers were last updated '+ago(m.age)+'. Check with them before handing off.'};
  const output={...answer,handoff:!m.stale&&result.handoff,member:options.member,reportedAt:iso(m.reportedAt),stale:m.stale,source:data.source};
  if(options.json)console.log(JSON.stringify(output));
  else{
   const {summary}=require('./agent-cli.cjs');
   console.log(options.member+' · updated '+ago(m.age)+(data.source==='cache'?' (cached, server unreachable)':''));
   for(const p of output.providers)console.log(summary(p));
   console.log(output.action.toUpperCase()+' · '+output.message+' Handoff: '+(output.handoff?'yes':'no')+'.');
  }
  return 0;
 }catch(error){return fail(error)}
}
module.exports={teamCommand,memberCommand,exits};
