'use strict';
// `pacer team` and `pacer plan --member`. Advice about a teammate uses the caller's clock and the member's own
// snapshot: their report, preferences, allow-list and handoff setting.
const {plan,handoff,handoffOptions,preferences,ageLimit,reasons}=require('./agent-advice.cjs');
const {team}=require('../team/team.cjs');
const exits={notConfigured:4,unknownMember:5,unreachable:6,noData:7,secureStore:8};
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
 // A protected store that cannot be used (PowerShell blocked or too slow) is not a missing setting or token.
 try{connection=t.connect()}catch(e){throw exit(e.code==='secure_store'?exits.secureStore:exits.notConfigured,e.message)}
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
 if(!snapshot)return {name,reportedAt:null,age:NaN,stale:true,report:null,at:now,empty:true,setting:null};
 const reportedAt=Date.parse(snapshot.reportedAt),age=now-reportedAt;
 const report=snapshot.version===1&&snapshot.data?.report?.version===1?snapshot.data.report:null;
 const stale=!(age<=ageLimit&&age>=-skew);
 const at=age<0&&!stale?reportedAt:now;
 // Stale numbers are read as they were at the member's last update. Without a usable report their handoff setting
 // is unknown: null, never the default.
 const last=plan(report,{mode:'autonomous'},stale&&Number.isFinite(reportedAt)?reportedAt:at);
 return {name,reportedAt,age,stale,report,at,empty:false,last,setting:last.asOf?preferences(report.preferences).handoff:null};
}
// The plan --member answer about one member who has sent data: unattended, locked to the provider, with the
// member's own preferences and a handoff yes/no from their handoff setting. Stale numbers mean verify, no handoff.
function advise(m,options,source){
 const result=handoff(m.report,options,m.at);
 let answer=result.answer;
 // plan's own words for a missing reading or an expired sign-in speak about the caller's own Pacer.
 if(answer.reason==='no-report')answer={...answer,message:m.name+'’s snapshot has no usable report. Check with them before handing off.'};
 else if(answer.providers.find(p=>p.name===answer.provider)?.state==='unknown'&&answer.reason!=='excluded')
  answer={...answer,message:m.name+'’s '+answer.provider+' numbers are not current: '+reasons[answer.reason]+'. Check with them before handing off.'};
 if(m.stale)answer={...answer,action:'verify',workers:0,recheckAt:null,reason:'stale-data',
  message:m.age<0?m.name+'’s clock is '+Math.ceil(-m.age/60000)+' min ahead of this computer’s, more than the 5 minutes allowed, so their numbers cannot be dated. Check with them before handing off.':
   m.name+'’s numbers were last updated '+ago(m.age)+'. Check with them before handing off.'};
 return {...answer,handoff:!m.stale&&result.handoff,member:m.name,reportedAt:iso(m.reportedAt),stale:m.stale,source};
}
function memberRow(entry,now){
 const m=describe(entry,now);
 return {name:m.name,reportedAt:iso(m.reportedAt),ageSeconds:Number.isFinite(m.age)?Math.round(m.age/1000):null,stale:m.stale,
  handoff:m.setting,
  providers:(m.last?.providers??[]).map(p=>({name:p.name,state:m.stale?'stale':p.state,lastState:p.state,weekLeft:p.weekLeft,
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
  const output=advise(m,advice,data.source);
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
// Why a member who sent data does not take this handoff, from their plan --member answer.
function why(a){
 if(a.stale)return 'stale-data';
 if(['excluded','not-tracked'].includes(a.reason))return a.reason;
 if(a.action==='verify'||a.action==='pause')return a.action;
 return 'handoff-setting';
}
function points(aheadBy){
 if(aheadBy==null)return 'pace unknown';
 if(aheadBy===0)return 'on plan';
 return Number(Math.abs(aheadBy).toFixed(2))+' points '+(aheadBy>0?'above':'below')+' plan';
}
function reasonText(m,provider){
 switch(m.reason){
  case 'no-data':return 'no data yet';
  case 'stale-data':return 'stale, '+(m.ageSeconds<0?'':'updated ')+ago(m.ageSeconds*1000);
  case 'excluded':return provider+' is outside their allowed providers';
  case 'not-tracked':return 'no '+provider+' data';
  case 'handoff-setting':return m.action+', and their handoff setting accepts '+handoffOptions[m.setting].text;
  default:return m.action+': '+(m.detail==='no-report'?'their snapshot has no usable report':reasons[m.detail]??m.detail??'no current reading');
 }
}
// `pacer suggest`: members whose handoff answer (exactly as plan --member gives it) is yes, most behind their own
// weekly plan first (lowest aheadBy; ties by name), then everyone else with the reason. Pacer only suggests.
async function suggestCommand(options,{home}={}){
 try{
  const now=Date.now(),data=await load(team({home}));
  if(!data.members.some(m=>m?.snapshot))throw exit(exits.noData,'No team member has sent data yet.');
  const caller=data.settings.member,advice={provider:options.provider,model:options.model};
  const suggested=[],ineligible=[];
  for(const entry of data.members){
   if(!entry||entry.name===caller&&!options.includeSelf)continue;
   const m=describe(entry,now);
   const base={member:m.name,reportedAt:iso(m.reportedAt),ageSeconds:Number.isFinite(m.age)?Math.round(m.age/1000):null,stale:m.stale};
   if(m.empty){ineligible.push({...base,reason:'no-data',action:null,detail:null,setting:null,message:m.name+' has not sent any team data yet.'});continue}
   const a=advise(m,advice,data.source);
   const {setting}=m;
   if(a.handoff){
    const row=a.providers.find(p=>p.name===a.provider);
    suggested.push({...base,action:a.action,aheadBy:row?.aheadBy??null,weekLeft:row?.weekLeft??null,todayLeft:row?.todayLeft??null,budget:row?.budget??null,setting});
   }else{
    // plan's own allow-list messages speak to the caller about their own Pacer.
    const message=a.reason==='excluded'?a.provider+' is outside '+m.name+'’s allowed providers.':
     a.reason==='not-tracked'?m.name+'’s Pacer has no '+a.provider+' data.':a.message;
    ineligible.push({...base,reason:why(a),action:a.action,detail:a.reason,setting,message});
   }
  }
  const byName=(a,b)=>a.member<b.member?-1:a.member>b.member?1:0;
  suggested.sort((a,b)=>(a.aheadBy??Infinity)-(b.aheadBy??Infinity)||byName(a,b));
  ineligible.sort(byName);
  const provider=options.model==='fable'?'Claude':options.provider;
  const result={version:1,provider,model:options.model??null,source:data.source,fetchedAt:iso(data.fetchedAt),
   ageSeconds:Math.round((now-data.fetchedAt)/1000),caller,includesCaller:options.includeSelf===true,suggested,ineligible};
  if(options.json)console.log(JSON.stringify(result));
  else{
   const label=provider+(options.model==='fable'?' (Fable)':'');
   console.log(data.source==='cache'?'Offline · team data from '+ago(now-data.fetchedAt)+', cached on this computer':'Suggest for '+label+' · '+data.settings.server);
   console.log('Take handoffs, most behind their own weekly plan first:');
   if(!suggested.length)console.log('  Nobody takes a '+label+' handoff right now.');
   suggested.forEach((s,i)=>console.log('  '+(i+1)+'. '+s.member+' · '+points(s.aheadBy)+' · '+(s.weekLeft==null?'week unknown':s.weekLeft+'% week left')+' · '+s.action));
   if(ineligible.length){
    console.log('Not suggested:');
    for(const m of ineligible)console.log('  '+m.member+' · '+reasonText(m,label));
   }
   console.log('Pacer only suggests. Nothing is sent.');
  }
  return 0;
 }catch(error){return fail(error)}
}
module.exports={teamCommand,memberCommand,suggestCommand,exits};
