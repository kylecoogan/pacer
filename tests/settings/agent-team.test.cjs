'use strict';
// Team commands against a local sync server seeded with made-up members' snapshots. Every Pacer path points
// at a temporary home folder, and every token is made up.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {spawnServer}=require('../../server/local.cjs');
const app=path.resolve(__dirname,'../../build/app');
const {team,buildSnapshot,installCommand,cacheLimit}=require(path.join(app,'team/team.cjs'));
const {plan}=require(path.join(app,'agents/agent-advice.cjs'));
const {publish}=require(path.join(app,'agents/agent-export.cjs'));
const windows=process.platform==='win32';
const adminToken='made-up-admin-token-0123456789';
const hour=3600000,day=24*hour;

function tempHome(t){
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer team test '));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 return home;
}
function pacer(home,...args){
 const env=typeof args[0]==='object'?args.shift():{};
 const r=spawnSync(process.execPath,[path.join(app,'agents','agent-cli.cjs'),...args],{cwd:home,encoding:'utf8',timeout:300000,windowsHide:true,
  env:{...process.env,HOME:home,USERPROFILE:home,PACER_STATUS_FILE:path.join(home,'.pacer','agent-status.local.json'),...env}});
 return {status:r.status,stdout:r.stdout,stderr:r.stderr,json:()=>JSON.parse(r.stdout)};
}
async function call(server,method,route,token,body){
 const r=await fetch(server.url+route,{method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:body&&JSON.stringify(body)});
 const data=await r.json();
 assert.ok(r.ok,method+' '+route+': '+JSON.stringify(data));
 return data;
}
// A member's agent report for Claude (and Codex when asked), observed at `at`.
function report(at,{claude={},prefs={},codex=false}={}){
 const row=(name,extra)=>({name,state:'ready',observedAt:at,weekLeft:60,resetAt:at+4*day,todayLeft:10,budget:15,dayEnds:at+4*hour,
  estimated:false,delta:-2,session:{left:70,observedAt:at,resetAt:at+2*hour},fable:name==='Claude'?{left:80,observedAt:at,resetAt:at+3*day}:null,banked:null,...extra});
 return {version:1,updatedAt:at,preferences:{enabled:false,alerts:true,allowed:['Codex','Claude','Gemini'],whenFast:'slow',whenSpent:'pause',maxWorkers:4,warnAhead:3,...prefs},
  accounts:[row('Claude',claude),...codex?[row('Codex',{})]:[]]};
}
async function addMember(server,name){return (await call(server,'POST','/v1/members',adminToken,{name})).token}
async function send(server,name,token,data){
 await call(server,'PUT','/v1/snapshots/'+name,token,buildSnapshot({report:data,history:[{day:'2026-12-16',Claude:12}]}));
}
// Configure `home` as member alice of `server`, with a made-up token saved in protected storage.
function join(home,server,token){
 const t=team({home});
 t.saveSettings({enabled:true,server:server.url,member:'alice'});
 t.token.save(token);
 return t;
}
async function seededTeam(t){
 const server=await spawnServer({adminToken});
 t.after(()=>server.stop());
 const now=Date.now();
 const alice=await addMember(server,'alice');
 const members={
  bob:report(now,{codex:true}),
  carol:report(now,{claude:{delta:5},prefs:{handoff:'proceed'}}),
  dave:report(now,{claude:{todayLeft:0},prefs:{whenSpent:'solo',handoff:'proceed-slow-or-solo'}}),
  erin:report(now,{prefs:{allowed:['Codex']}}),
  frank:report(now-20*60000),
  hal:report(now,{claude:{todayLeft:0},prefs:{handoff:'proceed-slow-or-solo'}}),
 };
 for(const [name,data] of Object.entries(members))await send(server,name,await addMember(server,name),data);
 await addMember(server,'gina');
 return {server,alice,members};
}

// A team for pacer suggest: alice (the caller) is furthest behind her plan; bob and dave tie at 2 points below.
async function suggestTeam(t){
 const server=await spawnServer({adminToken});
 t.after(()=>server.stop());
 const now=Date.now(),codexOnly=report(now,{codex:true});
 codexOnly.accounts=codexOnly.accounts.filter(a=>a.name==='Codex');
 const members={
  alice:report(now,{claude:{delta:-10}}),
  bob:report(now),
  carol:report(now,{claude:{delta:5},prefs:{handoff:'proceed'}}),
  dave:report(now,{claude:{todayLeft:0},prefs:{whenSpent:'solo',handoff:'proceed-slow-or-solo'}}),
  erin:report(now,{prefs:{allowed:['Codex']}}),
  frank:report(now-20*60000),
  hal:report(now,{claude:{todayLeft:0}}),
  ivan:report(now,{claude:{delta:-6,fable:{left:0,observedAt:now,resetAt:now+day}}}),
  kim:codexOnly,
  lee:{...report(now),accounts:[]},
 };
 const tokens={};
 for(const [name,data] of Object.entries(members)){tokens[name]=await addMember(server,name);await send(server,name,tokens[name],data)}
 await addMember(server,'gina');
 return {server,alice:tokens.alice};
}

test('pacer suggest ranks teammates who take handoffs by how far behind their own plan they are, then lists the rest with reasons',{skip:!windows},async t=>{
 const {server,alice}=await suggestTeam(t);
 const home=tempHome(t);join(home,server,alice);
 const r=pacer(home,'suggest','--provider','claude','--json');
 assert.equal(r.status,0,r.stderr);
 const data=r.json();
 assert.deepEqual([data.provider,data.model,data.source,data.caller,data.includesCaller],['Claude',null,'server','alice',false]);
 assert.deepEqual(data.suggested.map(s=>[s.member,s.aheadBy,s.action]),[['ivan',-6,'proceed'],['bob',-2,'proceed'],['dave',-2,'solo']],
  'most behind first; bob and dave tie and are listed by name');
 assert.deepEqual(data.ineligible.map(m=>[m.member,m.reason,m.action]),[
  ['carol','handoff-setting','slow'],['erin','excluded','verify'],['frank','stale-data','verify'],['gina','no-data',null],
  ['hal','pause','pause'],['kim','not-tracked','verify'],['lee','verify','verify']]);
 const frank=data.ineligible.find(m=>m.member==='frank');
 assert.ok(frank.stale&&frank.ageSeconds>=1200);
 assert.equal(data.ineligible.find(m=>m.member==='carol').setting,'proceed');
 assert.equal(data.ineligible.find(m=>m.member==='frank').setting,'proceed-or-slow','old numbers still carry their own setting');
 assert.equal(data.ineligible.find(m=>m.member==='lee').setting,null,'no usable report, so their setting is unknown');
 const human=pacer(home,'suggest','--provider','Claude');
 assert.equal(human.status,0,human.stderr);
 assert.match(human.stdout,/1\. ivan · 6 points below plan[\s\S]*2\. bob · 2 points below plan[\s\S]*3\. dave/);
 assert.match(human.stdout,/carol · slow, and their handoff setting accepts proceed only/);
 assert.match(human.stdout,/frank · stale, updated 20 min ago/);
 assert.match(human.stdout,/Pacer only suggests\. Nothing is sent\./);
 assert.doesNotMatch(human.stdout,/alice/);
 // A teammate's verify reason is about them, never the caller's own "open Pacer" advice.
 const lee=data.ineligible.find(m=>m.member==='lee');
 assert.match(human.stdout,/lee · verify: their snapshot has no usable report/);
 assert.match(lee.message,/^lee’s snapshot has no usable report/);
 assert.doesNotMatch(human.stdout+JSON.stringify(data.ineligible),/open Pacer|your allowed/i);
 // Every JSON field and reason suggest returns is listed in pacer --help.
 const help=pacer(home,'--help').stdout;
 for(const key of new Set([...Object.keys(data),...data.suggested.flatMap(Object.keys),...data.ineligible.flatMap(Object.keys),...data.ineligible.map(m=>m.reason)]))
  assert.match(help,new RegExp('(^|[^\\w-])'+key+'([^\\w-]|$)','m'),'pacer --help lists '+key);
});

test('a teammate’s expired sign-in or missing reading is described as theirs and never asks the user to act',{skip:!windows},async t=>{
 const {server,alice}=await seededTeam(t),now=Date.now();
 await send(server,'pia',await addMember(server,'pia'),report(now,{claude:{state:'signin'}}));
 await send(server,'quin',await addMember(server,'quin'),report(now,{claude:{state:'offline'}}));
 const home=tempHome(t);join(home,server,alice);
 const plans=['pia','quin'].map(name=>pacer(home,'plan','--member',name,'--provider','Claude','--json').json());
 assert.deepEqual(plans.map(p=>[p.action,p.reason,p.handoff]),[['verify','sign-in',false],['verify','no-current-reading',false]]);
 assert.match(plans[0].message,/^pia’s Claude numbers are not current: sign-in required/);
 for(const {message} of [...plans,...pacer(home,'suggest','--provider','Claude','--json').json().ineligible])assert.doesNotMatch(message,/the user|check again/i);
});

test('a member whose snapshot has no usable report has no known handoff setting',{skip:!windows},async t=>{
 const {server,alice}=await seededTeam(t),now=Date.now();
 const newer=buildSnapshot({report:report(now),history:[]});
 await call(server,'PUT','/v1/snapshots/mia',await addMember(server,'mia'),{...newer,version:2});
 await call(server,'PUT','/v1/snapshots/ned',await addMember(server,'ned'),{...newer,data:{}});
 const old=buildSnapshot({report:report(now-20*60000,{prefs:{handoff:'proceed'}}),history:[]});
 await call(server,'PUT','/v1/snapshots/oda',await addMember(server,'oda'),old);
 const home=tempHome(t);join(home,server,alice);
 const members=pacer(home,'team','--json').json().members,ineligible=pacer(home,'suggest','--provider','Claude','--json').json().ineligible;
 for(const name of ['mia','ned']){
  assert.equal(members.find(m=>m.name===name).handoff,null,name);
  assert.equal(ineligible.find(m=>m.member===name).setting,null,name);
 }
 // A stale report is still their own report.
 assert.equal(members.find(m=>m.name==='oda').handoff,'proceed');
 assert.equal(ineligible.find(m=>m.member==='oda').setting,'proceed');
 assert.match(pacer(home,'team').stdout,/mia\s+-\s+no usable data/);
 const human=pacer(home,'suggest','--provider','Claude').stdout;
 assert.match(human,/mia · verify: their snapshot has no usable report/);
 assert.doesNotMatch(human,/null|undefined/);
});

test('pacer suggest includes the caller only when asked, and --model fable checks the Fable budget too',{skip:!windows},async t=>{
 const {server,alice}=await suggestTeam(t);
 const home=tempHome(t);join(home,server,alice);
 const ask=(...args)=>{const r=pacer(home,'suggest',...args,'--json');assert.equal(r.status,0,r.stderr);return r.json()};
 const self=ask('--provider','Claude','--include-self');
 assert.equal(self.includesCaller,true);
 assert.deepEqual(self.suggested.map(s=>s.member),['alice','ivan','bob','dave']);
 const fable=ask('--model','fable');
 assert.deepEqual([fable.provider,fable.model],['Claude','fable']);
 assert.deepEqual(fable.suggested.map(s=>s.member),['bob','dave']);
 const ivan=fable.ineligible.find(m=>m.member==='ivan');
 assert.deepEqual([ivan.reason,ivan.detail],['pause','fable-limit'],'ivan’s Fable limit is reached');
 assert.match(pacer(home,'suggest','--model','fable').stdout,/ivan · pause: the Fable limit is reached/);
 const gemini=ask('--provider','Gemini');
 assert.deepEqual(gemini.suggested,[]);
 assert.match(pacer(home,'suggest','--provider','Gemini').stdout,/Nobody takes a Gemini handoff right now/);
});

test('pacer suggest uses the team error exit codes and, offline, the cached data where stale members are never suggested',{skip:!windows},async t=>{
 const {server,alice}=await suggestTeam(t);
 const home=tempHome(t);
 let r=pacer(home,'suggest','--provider','Claude');
 assert.equal(r.status,4);assert.match(r.stderr,/Team mode is off/);
 const tm=join(home,server,'made-up-wrong-token-000000');
 r=pacer(home,'suggest','--provider','Claude');
 assert.equal(r.status,4);assert.match(r.stderr,/refused/);
 tm.token.save(alice);
 for(const args of [[],['--member','bob','--provider','Claude'],['--provider','Claude','--workers','2'],['--provider','Codex','--model','fable'],
  ['--provider','Claude','--include-self','--include-self'],['--provider','--include-self','Claude'],['--include-self','--provider'],['--provider','Claude','--mode','autonomous']])
  assert.equal(pacer(home,'suggest',...args).status,2,args.join(' '));
 const live=pacer(home,'suggest','--provider','Claude','--json');
 assert.equal(live.status,0,live.stderr);
 await server.stop();
 const offline=pacer(home,'suggest','--provider','Claude','--json');
 assert.equal(offline.status,0,offline.stderr);
 const cached=offline.json();
 assert.equal(cached.source,'cache');
 assert.ok(cached.ageSeconds>=0);
 assert.deepEqual(cached.suggested.map(s=>s.member),live.json().suggested.map(s=>s.member));
 assert.ok(!cached.suggested.some(s=>s.stale));
 assert.equal(cached.ineligible.find(m=>m.member==='frank').reason,'stale-data');
 assert.match(pacer(home,'suggest','--provider','Claude').stdout,/^Offline · team data from (just now|\d+ min ago)/);
 // 6: unreachable with nothing cached.
 fs.rmSync(tm.files.cache);
 r=pacer(home,'suggest','--provider','Claude');
 assert.equal(r.status,6);assert.match(r.stderr,/could not be reached/);
 // 7: nobody on the team has sent data.
 const empty=await spawnServer({adminToken});
 t.after(()=>empty.stop());
 const lonely=tempHome(t);join(lonely,empty,await addMember(empty,'alice'));
 r=pacer(lonely,'suggest','--provider','Claude');
 assert.equal(r.status,7);assert.match(r.stderr,/No team member has sent data/);
 assert.match(pacer(home,'--help').stdout,/pacer suggest --provider Claude[\s\S]*behind their\s+own weekly plan/);
});

test('the member token is kept encrypted for the current user and never as plain text',{skip:!windows},t=>{
 const home=tempHome(t),tm=team({home}),token='made-up-member-token-abc123';
 assert.equal(tm.token.read(),null);
 tm.token.save(token);
 const stored=fs.readFileSync(tm.files.token,'utf8');
 assert.ok(!stored.includes(token));
 assert.doesNotMatch(Buffer.from(stored,'base64').toString('latin1'),/made-up-member-token/);
 assert.equal(tm.token.read(),token);
 fs.writeFileSync(tm.files.token,Buffer.from('not protected').toString('base64'));
 assert.equal(tm.token.read(),null,'a blob this user did not protect is not a token');
 tm.token.clear();
 assert.equal(fs.existsSync(tm.files.token),false);
 assert.equal(tm.token.read(),null);
});

test('macOS and Linux get an explicit not-supported error and no token file',t=>{
 const home=tempHome(t);
 for(const platform of ['darwin','linux']){
  const tm=team({home,platform});
  assert.throws(()=>tm.token.save('made-up-member-token-abc123'),e=>e.code==='unsupported');
  assert.throws(()=>tm.token.read(),e=>e.code==='unsupported');
  assert.equal(fs.existsSync(tm.files.token),false);
 }
});

test('settings refuse plain http to another computer and names that are not member names',t=>{
 const tm=team({home:tempHome(t)});
 assert.throws(()=>tm.saveSettings({enabled:true,server:'http://team.example',member:'alice'}),/https/);
 assert.throws(()=>tm.saveSettings({enabled:true,server:'https://team.example',member:'a.b'}),/no dots/);
 assert.deepEqual(tm.saveSettings({enabled:true,server:'https://team.example/',member:'Alice'}),{enabled:true,server:'https://team.example',member:'alice'});
 assert.deepEqual(tm.readSettings(),{enabled:true,server:'https://team.example',member:'alice'});
});

test('a snapshot carries a schema version, the report time and stays within 64 KB',()=>{
 const at=Date.parse('2026-12-17T20:00:00Z'),s=buildSnapshot({report:report(at),history:[]});
 assert.deepEqual([s.version,s.reportedAt],[1,'2026-12-17T20:00:00.000Z']);
 assert.equal(s.data.report.preferences.whenFast,'slow');
 assert.throws(()=>buildSnapshot({report:report(at),history:['x'.repeat(70000)]}),/64 KB/);
});

test('plan --member gives the usual advice about a teammate with a handoff answer from their own setting',{skip:!windows},async t=>{
 const {server,alice}=await seededTeam(t);
 const home=tempHome(t);join(home,server,alice);
 const ask=(name,...extra)=>{
  const r=pacer(home,'plan','--json','--member',name,...extra);
  assert.equal(r.status,0,r.stderr);
  return r.json();
 };
 const own=plan(null,{provider:'Claude'},Date.now());
 const bob=ask('Bob','--provider','claude','--workers','3');
 assert.deepEqual(Object.keys(bob).sort(),[...Object.keys(own),'handoff','member','reportedAt','stale','source'].sort(),'same shape as plan --json, plus handoff and where the data came from');
 assert.deepEqual([bob.action,bob.mode,bob.provider,bob.workers,bob.handoff,bob.member,bob.source],['proceed','autonomous','Claude',3,true,'bob','server']);
 const help=pacer(home,'--help').stdout;
 for(const key of [...Object.keys(bob),...Object.keys(bob.providers[0])])assert.match(help,new RegExp('(^|[^\\w-])'+key+'([^\\w-]|$)','m'),'pacer --help lists '+key);
 assert.equal(ask('bob','--model','fable').handoff,true);
 // Locked to the requested provider: no switch to Codex even though Codex is ready.
 const carol=ask('carol','--provider','Claude');
 assert.deepEqual([carol.action,carol.handoff],['slow',false],'carol takes handoffs only on proceed');
 const dave=ask('dave','--provider','Claude');
 assert.deepEqual([dave.action,dave.handoff],['solo',true],'dave accepts proceed, slow or solo');
 const hal=ask('hal','--provider','Claude');
 assert.deepEqual([hal.action,hal.handoff],['pause',false],'pause is never a handoff, whatever the setting');
 const erin=ask('erin','--provider','Claude');
 assert.deepEqual([erin.action,erin.reason,erin.handoff],['verify','excluded',false],'outside erin’s allow-list');
 const frank=ask('frank','--provider','Claude');
 assert.deepEqual([frank.action,frank.reason,frank.handoff,frank.stale,frank.workers],['verify','stale-data',false,true,0]);
 assert.match(frank.message,/20 min ago/);
 const human=pacer(home,'plan','--member','bob','--provider','Claude');
 assert.equal(human.status,0,human.stderr);
 assert.match(human.stdout,/PROCEED.*Handoff: yes/);
});

test('pacer team shows every member, and offline it shows the cached numbers with their age',{skip:!windows},async t=>{
 const {server,alice}=await seededTeam(t);
 const home=tempHome(t),tm=join(home,server,alice);
 const live=pacer(home,'team','--json');
 assert.equal(live.status,0,live.stderr);
 const data=live.json();
 assert.equal(data.source,'server');
 assert.deepEqual(data.members.map(m=>m.name),['alice','bob','carol','dave','erin','frank','gina','hal']);
 const bob=data.members.find(m=>m.name==='bob');
 assert.deepEqual(bob.providers.map(p=>[p.name,p.state,p.weekLeft,p.todayLeft,p.budget]),[['Claude','ready',60,10,15],['Codex','ready',60,10,15]]);
 assert.ok(bob.providers[0].resetAt&&bob.reportedAt&&bob.ageSeconds>=0);
 assert.equal(bob.handoff,'proceed-or-slow');
 const help=pacer(home,'--help').stdout;
 for(const key of [...Object.keys(data),...Object.keys(bob),...Object.keys(bob.providers[0])])assert.match(help,new RegExp('(^|[^\\w-])'+key+'([^\\w-]|$)','m'),'pacer --help lists '+key);
 const frank=data.members.find(m=>m.name==='frank');
 assert.deepEqual([frank.stale,frank.providers[0].state,frank.providers[0].weekLeft],[true,'stale',60],'stale numbers are shown as of their last update');
 assert.ok(frank.ageSeconds>=1200);
 assert.deepEqual(data.members.find(m=>m.name==='gina').providers,[]);
 const table=pacer(home,'team');
 assert.equal(table.status,0,table.stderr);
 assert.match(table.stdout,/Member\s+Provider\s+State\s+Week left\s+Today\s+Resets\s+Updated/);
 assert.match(table.stdout,/bob\s+Claude\s+ready\s+60%\s+10% of 15%/);
 assert.match(table.stdout,/frank\s+Claude\s+stale\s+60%.*20 min ago/);
 assert.match(table.stdout,/gina\s+-\s+no data/);
 assert.ok(fs.statSync(tm.files.cache).size<=cacheLimit);

 await server.stop();
 const offline=pacer(home,'team','--json');
 assert.equal(offline.status,0,offline.stderr);
 const cached=offline.json();
 assert.equal(cached.source,'cache');
 assert.ok(cached.ageSeconds>=0&&Date.parse(cached.fetchedAt)>=Date.parse(data.fetchedAt));
 assert.deepEqual(cached.members.find(m=>m.name==='bob').providers,bob.providers);
 assert.match(pacer(home,'team').stdout,/^Offline · team data from (just now|\d+ min ago)/);
 const advice=pacer(home,'plan','--json','--member','bob','--provider','Claude');
 assert.equal(advice.status,0,advice.stderr);
 assert.deepEqual([advice.json().source,advice.json().handoff],['cache',true]);
 assert.equal(pacer(home,'plan','--json','--member','zed','--provider','Claude').status,6,'unknown to the cache while offline');
 // An oversized cache is ignored rather than read.
 fs.writeFileSync(tm.files.cache,' '.repeat(cacheLimit+1));
 const ignored=pacer(home,'team');
 assert.equal(ignored.status,6);assert.match(ignored.stderr,/could not be reached/);
});

test('team commands return distinct exit codes for each error',{skip:!windows},async t=>{
 const {server,alice}=await seededTeam(t);
 const home=tempHome(t);
 // 4: not configured, switched off, no token, or a refused token.
 let r=pacer(home,'team');
 assert.equal(r.status,4);assert.match(r.stderr,/Team mode is off/);
 const tm=team({home});
 tm.saveSettings({enabled:false,server:server.url,member:'alice'});
 assert.equal(pacer(home,'plan','--json','--member','bob','--provider','Claude').status,4);
 tm.saveSettings({enabled:true,server:server.url,member:'alice'});
 r=pacer(home,'team');assert.equal(r.status,4);assert.match(r.stderr,/No team token/);
 tm.token.save('made-up-wrong-token-000000');
 r=pacer(home,'team');assert.equal(r.status,4);assert.match(r.stderr,/refused/);
 tm.token.save(alice);
 // 5: unknown member.
 r=pacer(home,'plan','--json','--member','zed','--provider','Claude');
 assert.equal(r.status,5);assert.match(r.stderr,/zed/);
 // 7: a registered member who has not sent data yet.
 r=pacer(home,'plan','--json','--member','gina','--provider','Claude');
 assert.equal(r.status,7);assert.match(r.stderr,/gina/);
 // 2: bad arguments.
 for(const args of [['plan','--member','bob'],['plan','--member','b.ob','--provider','Claude'],['plan','--member','bob','--provider','Claude','--mode','interactive'],
  ['status','--member','bob','--provider','Claude'],['team','--provider','Claude']])assert.equal(pacer(home,...args).status,2,args.join(' '));

 // 7: no member of a team has sent data.
 const empty=await spawnServer({adminToken});
 t.after(()=>empty.stop());
 const token=await addMember(empty,'alice');
 const lonely=tempHome(t);join(lonely,empty,token);
 r=pacer(lonely,'team');
 assert.equal(r.status,7);assert.match(r.stderr,/No team member has sent data/);
 // 6: unreachable with nothing cached.
 const gone=await spawnServer({adminToken});
 const unreachable=tempHome(t);join(unreachable,gone,'made-up-member-token-zzz');
 await gone.stop();
 r=pacer(unreachable,'plan','--json','--member','bob','--provider','Claude');
 assert.equal(r.status,6);assert.match(r.stderr,/could not be reached/);
 assert.equal(pacer(unreachable,'team','--json').status,6);
 assert.match(pacer(home,'--help').stdout,/4 team mode not configured[\s\S]*5 unknown team member[\s\S]*6 team server unreachable[\s\S]*7 no team data/);
});

test('your own plan --json gains only the handoff field and the saved decisions',t=>{
 const home=tempHome(t),now=Date.now();
 const own=report(now,{prefs:{enabled:true,allowed:['Claude']}});
 publish(path.join(home,'.pacer','agent-status.local.json'),own);
 for(const [args,handoff] of [[['--provider','Claude'],true],[['--provider','Claude','--mode','interactive'],true],[[],false],[['--model','fable'],true]]){
  const r=pacer(home,'plan','--json',...args);
  assert.equal(r.status,0,r.stderr);
  const {handoff:value,...rest}=r.json();
  assert.equal(value,handoff,args.join(' '));
  const options={};
  if(args.includes('--provider'))options.provider='Claude';
  if(args.includes('--model'))options.model='fable';
  if(args.includes('--mode'))options.mode='interactive';
  const expected=plan(own,options,Date.now());
  assert.deepEqual(Object.keys(rest),[...Object.keys(expected),'decisions','moreDecisions','decisionProblem']);
  assert.deepEqual([rest.action,rest.mode,rest.provider],[expected.action,expected.mode,expected.provider]);
 }
 own.accounts[0].delta=6;publish(path.join(home,'.pacer','agent-status.local.json'),own);
 assert.equal(pacer(home,'plan','--json','--provider','Claude').json().handoff,true,'slow counts under the default setting');
 own.preferences.handoff='proceed';publish(path.join(home,'.pacer','agent-status.local.json'),own);
 assert.equal(pacer(home,'plan','--json','--provider','Claude').json().handoff,false);
 assert.doesNotMatch(pacer(home,'status','--json').stdout,/handoff"?:(true|false)/,'status --json is unchanged');
 fs.rmSync(path.join(home,'.pacer','agent-status.local.json'));
 const missing=pacer(home,'plan','--json','--provider','Claude');
 assert.deepEqual([missing.status,missing.json().action,missing.json().handoff],[3,'verify',false]);
});

test('turning team mode on installs the pacer command with the team files, without linking agents',{skip:!windows},async t=>{
 const {server,alice}=await seededTeam(t);
 const home=tempHome(t);join(home,server,alice);
 const options={home,node:process.execPath,cli:path.join(app,'agents','agent-cli.cjs')};
 installCommand({...options,enabled:true});
 const bin=path.join(home,'.local','bin','pacer.cmd');
 assert.ok(fs.existsSync(bin));
 for(const name of ['agents/agent-team.cjs','team/team.cjs','team/team-rules.cjs','team/token-store.cjs','team/team-cache.cjs','team/sync-client.cjs'])
  assert.ok(fs.existsSync(path.join(home,'.pacer','cli',...name.split('/'))),name);
 assert.equal(fs.existsSync(path.join(home,'.claude')),false,'no agent profile is linked');
 const run=(...args)=>spawnSync('cmd.exe',['/d','/c','call',bin,...args],{cwd:home,encoding:'utf8',timeout:300000,windowsHide:true,
  env:{...process.env,USERPROFILE:home,HOME:home}});
 const r=run('plan','--json','--member','bob','--provider','Claude');
 assert.equal(r.status,0,r.stderr);
 assert.equal(JSON.parse(r.stdout).handoff,true);
 assert.equal(run('team').status,0);
 // Linking agents and disconnecting them later keeps the command for team mode.
 const {linker}=require(path.join(app,'agents','agent-links.cjs'));
 const links=linker(options);
 links.configure(['claude'],true);
 assert.ok(fs.existsSync(path.join(home,'.claude','CLAUDE.md')));
 links.disconnect();
 assert.equal(fs.existsSync(path.join(home,'.claude','CLAUDE.md')),false);
 assert.ok(fs.existsSync(bin),'team mode still needs the command');
 assert.equal(run('team','--json').status,0);
 installCommand({...options,enabled:false});
 assert.equal(fs.existsSync(bin),false);
 assert.deepEqual(fs.readdirSync(path.join(home,'.pacer','cli')),[]);
});

test('an update replaces the command files that earlier versions copied directly into .pacer/cli',{skip:!windows},t=>{
 const home=tempHome(t),{createHash}=require('node:crypto');
 const digest=s=>createHash('sha256').update(s).digest('hex');
 const cliDir=path.join(home,'.pacer','cli'),bin=path.join(home,'.local','bin','pacer.cmd');
 fs.mkdirSync(cliDir,{recursive:true});fs.mkdirSync(path.dirname(bin),{recursive:true});
 const commands={};
 for(const name of ['agent-cli.cjs','agent-advice.cjs','agent-links.cjs']){
  const body='// earlier '+name+'\n';fs.writeFileSync(path.join(cliDir,name),body);commands[name]=digest(body);
 }
 const launcher='@echo off\r\nrem Pacer local CLI\r\n';fs.writeFileSync(bin,launcher);
 fs.writeFileSync(path.join(home,'.pacer','links.local.json'),JSON.stringify({version:1,profiles:{},commands,launcher:digest(launcher)}));
 installCommand({home,node:process.execPath,cli:path.join(app,'agents','agent-cli.cjs'),enabled:true});
 assert.deepEqual(fs.readdirSync(cliDir).sort(),['agents','team']);
 assert.match(fs.readFileSync(bin,'utf8'),/agents\\agent-cli\.cjs/);
 const manifest=JSON.parse(fs.readFileSync(path.join(home,'.pacer','links.local.json'),'utf8'));
 assert.deepEqual([manifest.agents,manifest.team],[true,true]);
});

test('a protected-storage failure is reported as such, never as a missing token',{skip:!windows},t=>{
 const home=tempHome(t),tm=team({home});
 tm.saveSettings({enabled:true,server:'https://team.example',member:'alice'});
 tm.token.save('made-up-member-token-abc123');
 // After Node starts, point Windows PowerShell at a folder without it, as if it were blocked or missing.
 const broken={SystemRoot:path.join(home,'no-windows')},preload=path.join(home,'no-powershell.cjs');
 fs.writeFileSync(preload,'process.env.SystemRoot='+JSON.stringify(broken.SystemRoot)+';\n');
 // 8: its own exit code, separate from 4 (not configured or token refused), for every team command.
 for(const args of [['team'],['plan','--json','--member','bob','--provider','Claude'],['suggest','--provider','Claude']]){
  const r=pacer(home,{NODE_OPTIONS:'--require '+JSON.stringify(preload)},...args);
  assert.equal(r.status,8,args.join(' '));
  assert.match(r.stderr,/protected storage could not be used/);
  assert.doesNotMatch(r.stderr,/No team token|made-up-member-token/);
 }
 assert.match(pacer(home,'--help').stdout,/8 protected storage could not be used/);
 const saved=process.env.SystemRoot;
 process.env.SystemRoot=broken.SystemRoot;
 try{assert.throws(()=>tm.token.read(),e=>e.code==='secure_store'&&!e.message.includes('made-up'))}
 finally{process.env.SystemRoot=saved}
});

test('a snapshot from a clock up to 5 minutes ahead counts as just reported; further ahead it is stale',{skip:!windows},async t=>{
 // The server refuses snapshots more than 5 minutes ahead, so this team data comes from the cache.
 const gone=await spawnServer({adminToken});
 const home=tempHome(t),tm=join(home,gone,'made-up-member-token-zzz');
 await gone.stop();
 const now=Date.now(),entry=(name,at)=>({name,snapshot:{...buildSnapshot({report:report(at)}),receivedAt:new Date(now).toISOString()}});
 tm.cache.write({server:tm.readSettings().server,fetchedAt:now,serverTime:new Date(now).toISOString(),
  members:[entry('hank',now+2*60000),entry('ivy',now+10*60000)]});
 const ask=name=>{const r=pacer(home,'plan','--json','--member',name,'--provider','Claude');assert.equal(r.status,0,r.stderr);return r.json()};
 const hank=ask('hank');
 assert.deepEqual([hank.action,hank.handoff,hank.stale],['proceed',true,false]);
 const ivy=ask('ivy');
 assert.deepEqual([ivy.action,ivy.reason,ivy.handoff,ivy.stale],['verify','stale-data',false,true]);
 assert.match(ivy.message,/clock is 10 min ahead/);
 assert.doesNotMatch(ivy.message,/just now/);
 assert.match(pacer(home,'--help').stdout,/up to 5 minutes ahead/);
});