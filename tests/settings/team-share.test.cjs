'use strict';
// The desktop app's side of team mode: the snapshot it sends after readings, at the same seam as the local
// agent report (agent-bridge.test.cjs). Every Pacer path points at a temporary home folder, and every token is
// made up.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {fixture}=require('../fixtures/weighted-fixtures.cjs');
const app=path.resolve(__dirname,'../../build/app');
const {sharer,snapshot}=require(path.join(app,'team/team-share.cjs'));
const {team,buildSnapshot}=require(path.join(app,'team/team.cjs'));
const {report}=require(path.join(app,'agents/agent-export.cjs'));
const {create:bridge}=require(path.join(app,'agents/agent-bridge.cjs'));
const {plan}=require(path.join(app,'agents/agent-advice.cjs'));
const {startServer}=require('../../server/local.cjs');
const windows=process.platform==='win32';
const adminToken='made-up-admin-token-0123456789',memberToken='made-up-member-token-abc123';
const {History}=require(path.join(app,'usage/weekly-history-store.cjs'));
const Setup=require(path.join(app,'settings/setup.cjs'));
const hour=3600000,day=24*hour,minute=60000;
const schedule={timezone:'America/Los_Angeles',startHour:8,endHour:24,weekdayWeights:[1,1,1,1,1,1,1]};
const command={node:process.execPath,cli:path.join(app,'agents','agent-cli.cjs')};

function tempHome(t){
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer share test '));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 return home;
}
// Claude's weekly usage, rising half a point an hour, sampled every 20 minutes over two weekly cycles.
function claudeHistory(home,now){
 const iso=t=>new Date(t).toISOString(),observations=[];
 const cycles=[[now-12*day,now-5*day],[now-5*day,now+2*day]];
 for(const [start,reset] of cycles)for(let at=start;at<=Math.min(reset-minute,now);at+=20*minute)
  observations.push({provider:'Claude',limitId:'claude-shared',slot:'seven_day',startAt:iso(start),resetAt:iso(reset),observedAt:iso(at),
   usedPercent:Number(((at-start)/hour*.5).toFixed(4)),startInferred:true,source:'Official Claude Code /usage UI'});
 const file=path.join(home,'weekly-samples.local.json');
 fs.writeFileSync(file,JSON.stringify({version:1,observations}));
 return new History({file});
}
function settings(agents={}){
 return Setup.validate({...Setup.defaults(),providers:['Codex','Claude'],schedule,agents:{enabled:false,allowed:['Codex'],handoff:'proceed',...agents}});
}

test('the snapshot carries every provider Pacer reads, the preferences with the handoff setting, and 8 days of daily history',t=>{
 const home=tempHome(t),now=Math.floor(Date.now()/minute)*minute,s=settings();
 const dashboard=['Codex','Claude','Gemini'].map(n=>fixture(n==='Gemini'?'Claude':n,'weighted',now)).map((d,i)=>i===2?{...d,name:'Gemini'}:d);
 const body=snapshot({report:bridge({home}).full(s,dashboard,now),history:claudeHistory(home,now).daily(schedule,s.providers,now)});
 assert.equal(body.version,1);
 assert.equal(body.reportedAt,new Date(now).toISOString());
 const {report,history}=body.data;
 // Agent access is off and allows only Codex, yet the team sees both providers Pacer reads, and not Gemini.
 assert.deepEqual(report.accounts.map(a=>a.name),['Codex','Claude']);
 assert.equal(report.preferences.enabled,false);
 assert.equal(report.preferences.handoff,'proceed');
 assert.deepEqual(report.preferences.allowed,['Codex']);
 assert.ok(report.accounts.every(a=>a.state&&Number.isFinite(a.weekLeft)));
 // History: whole and partial waking days from both weekly cycles, none older than 8 days or in the future.
 assert.ok(history.length>=8,'about 8 days of Claude history: '+history.length);
 assert.ok(history.every(d=>d.provider==='Claude'&&Date.parse(d.end)>now-8*day&&Date.parse(d.start)<=now));
 assert.equal(new Set(history.map(d=>d.weekResetAt)).size,2,'days from the previous and the current week');
 const whole=history.filter(d=>d.status==='complete');
 assert.ok(whole.length>=5);
 // Usage rises half a point an hour, so a whole waking day's use is half its length in hours.
 for(const d of whole)assert.ok(Math.abs(d.used-(Date.parse(d.end)-Date.parse(d.start))/hour*.5)<.01,JSON.stringify(d));
 // A week that resets while the member sleeps starts with a stretch that has no allowance (budget 0) but may have use.
 assert.ok(whole.every(d=>Number.isFinite(d.budget)&&d.budget>=0));
 assert.ok(whole.filter(d=>d.budget>0).length>=5);
 assert.ok(Buffer.byteLength(JSON.stringify(body))<=64*1024);
});

test('a refill stays on this computer: the team snapshot has neither its time nor its amount',t=>{
 const now=Math.floor(Date.now()/minute)*minute,data=require('../fixtures/reset-fixtures.cjs').refilledClaude(now);
 const local=bridge({home:tempHome(t)}).full(settings(),[data],now),kept=structuredClone(local);
 assert.ok(local.accounts[0].refill,'the local report has it');
 const {refill,...rest}=local.accounts[0];
 assert.deepEqual(snapshot({report:local}).data.report,{...local,accounts:[rest]});
 assert.deepEqual(local,kept);
});
test('daily history follows the providers Pacer reads',t=>{
 const home=tempHome(t),now=Math.floor(Date.now()/minute)*minute,history=claudeHistory(home,now);
 assert.deepEqual(history.daily(schedule,['Codex'],now),[]);
 assert.ok(history.daily(schedule,['Claude'],now).length>=8);
 assert.throws(()=>history.daily(schedule,undefined,now),/providers/);
});

test('history is trimmed, oldest days first, so the snapshot stays within 64 KB',()=>{
 const now=Date.parse('2027-10-13T20:00:00Z'),dashboard=['Codex','Claude'].map(n=>fixture(n,'weighted',now));
 const history=Array.from({length:2000},(_,i)=>({provider:'Claude',day:'d'+i,start:new Date(now-(2000-i)*minute).toISOString(),
  end:new Date(now-(1999-i)*minute).toISOString(),weekResetAt:new Date(now+day).toISOString(),budget:10,used:5,status:'complete'}));
 const full=report(dashboard,settings().agents,now);
 assert.throws(()=>buildSnapshot({report:full,history}),{code:'too_large'});
 const body=snapshot({report:full,history});
 const size=Buffer.byteLength(JSON.stringify(body));
 assert.ok(size<=64*1024&&size>48*1024,'fills most of the limit: '+size);
 assert.ok(body.data.history.length<2000);
 assert.equal(body.data.history.at(-1).day,'d1999','the newest day is kept');
 assert.deepEqual(body.data.report.accounts.map(a=>a.name),['Codex','Claude'],'the report is never trimmed');
});

test('a reading that leaves out a session limit at 0 cannot tell teammates there is room, with agent access off or on',t=>{
 const now=Date.parse('2027-10-13T20:00:00Z'),later=now+10000,options={provider:'Claude',mode:'autonomous'};
 const run=(home,agents)=>{
  const s=settings({enabled:agents,allowed:['Codex','Claude']}),dashboard=['Codex','Claude'].map(n=>fixture(n,'weighted',now));
  const integration=bridge({home,...command});
  if(agents)require(path.join(app,'agents/agent-links.cjs')).linker({home}).configure([],false);
  const claude=dashboard[1],session=claude.windows.find(w=>w.slot==='five_hour');
  session.remaining=0;
  integration.update(s,dashboard,now);
  assert.equal(plan(integration.full(s,dashboard,now),options,now).action,'pause');
  claude.windows=claude.windows.filter(w=>w!==session);
  integration.update(s,dashboard,later);
  const team=snapshot({report:integration.full(s,dashboard,later)}).data.report;
  assert.equal(team.accounts.find(a=>a.name==='Claude').session.left,0);
  assert.ok(['verify','pause'].includes(plan(team,options,later).action));
  return {integration,s,dashboard};
 };
 run(tempHome(t),false);
 // With agent access on, the local agent report keeps its behaviour and agrees with the team snapshot.
 const {integration,s,dashboard}=run(tempHome(t),true);
 assert.equal(integration.info(s,dashboard,later).report.accounts.find(a=>a.name==='Claude').session.left,0);
});

test('limit memory is kept only while agent access or team mode is on, and a failure in it is not passed on',t=>{
 const now=Date.parse('2027-10-13T20:00:00Z'),dashboard=['Codex','Claude'].map(n=>fixture(n,'weighted',now));
 for(const [agents,on,kept] of [[false,false,false],[true,false,true],[false,true,true]]){
  const home=tempHome(t),limitFile=path.join(home,'Pacer data','limit-memory.local.json'),integration=bridge({home,limitFile,...command});
  assert.equal(integration.remember(settings({enabled:agents}),dashboard,{team:on},now),kept);
  assert.equal(fs.existsSync(limitFile),kept);
  assert.deepEqual(fs.readdirSync(home),kept?['Pacer data']:[],'nothing else is written');
 }
 const broken=[{get name(){throw Error('unreadable')}}];
 assert.equal(bridge({home:tempHome(t),...command}).remember(settings(),broken,{team:true},now),false);
 // What it remembers is what the team snapshot then uses.
 const integration=bridge({home:tempHome(t),...command}),claude=dashboard[1],session=claude.windows.find(w=>w.slot==='five_hour');
 session.remaining=0;
 integration.remember(settings(),dashboard,{team:true},now);
 claude.windows=claude.windows.filter(w=>w!==session);
 assert.equal(integration.full(settings(),dashboard,now+10000).accounts.find(a=>a.name==='Claude').session.left,0);
});

test('after a restart, a session limit at 0 still holds for the team snapshot, whatever the agent access setting',t=>{
 const now=Date.parse('2027-10-13T20:00:00Z'),later=now+10000,options={provider:'Claude',mode:'autonomous'};
 for(const agents of [{enabled:false},{enabled:true,allowed:['Codex']}]){
  const home=tempHome(t),s=settings(agents),dashboard=['Codex','Claude'].map(n=>fixture(n,'weighted',now));
  const limitFile=path.join(home,'Pacer data','limit-memory.local.json');
  if(agents.enabled)require(path.join(app,'agents/agent-links.cjs')).linker({home}).configure([],false);
  const claude=dashboard[1],session=claude.windows.find(w=>w.slot==='five_hour');
  session.remaining=0;
  const before=bridge({home,limitFile,...command});
  before.full(s,dashboard,now);before.update(s,dashboard,now);
  claude.windows=claude.windows.filter(w=>w!==session);
  const after=bridge({home,limitFile,...command});
  const team=snapshot({report:after.full(s,dashboard,later)}).data.report;
  assert.equal(team.accounts.find(a=>a.name==='Claude').session.left,0,JSON.stringify(agents));
  assert.ok(['verify','pause'].includes(plan(team,options,later).action));
  // The saved memory is small and holds only limits and the last reading.
  const saved=fs.readFileSync(limitFile,'utf8');
  assert.ok(Buffer.byteLength(saved)<=32768);
  assert.deepEqual(Object.keys(JSON.parse(saved)),['version','accounts']);
  assert.ok(JSON.parse(saved).accounts.every(a=>Object.keys(a).every(k=>['name','session','fable','last'].includes(k))));
 }
});

// A fetch that records every call and answers like the sync server would.
function recorder(answer=()=>new Response(JSON.stringify({ok:true}),{status:200})){
 const calls=[];
 const fetch=async(url,init)=>{calls.push({url,init});return answer(url,init)};
 return {calls,fetch};
}
// A stand-in for the protected token store whose read can be held open.
function secrets(saved=null){
 let open;
 const store={saved,reads:0,hold(){store.gate=new Promise(r=>open=r)},release(){open()},
  // A read returns what was saved when it started, as decrypting a blob read from disk would.
  async readAsync(){store.reads++;const value=store.saved;await store.gate;return value},async saveAsync(v){store.saved=v}};
 return store;
}
const source=(names=['Codex','Claude'])=>now=>({report:report(names.map(n=>fixture(n,'weighted',now)),settings().agents,now),history:[]});
const both=source();
const sent=call=>JSON.parse(call.init.body);

test('with team mode off, readings make no network call and write nothing',{skip:!windows},async t=>{
 const home=tempHome(t),net=recorder(),now=Date.now();
 const fresh=sharer({home,fetch:net.fetch,settle:0});
 for(let i=0;i<5;i++)assert.equal(fresh.reading(both,now+i*2*minute),null);
 assert.equal(fs.existsSync(path.join(home,'.pacer')),false,'a new user has no team files');
 // A member who has set up team mode and switched it off: address, name and token are all saved.
 const tm=team({home});
 tm.saveSettings({enabled:false,server:'https://team.example',member:'alice'});
 tm.token.save(memberToken);
 const before=fs.readdirSync(path.join(home,'.pacer')).sort();
 const off=sharer({home,fetch:net.fetch,settle:0});
 for(let i=0;i<5;i++)assert.equal(off.reading(both,now+i*2*minute),null);
 assert.equal(net.calls.length,0);
 assert.deepEqual(fs.readdirSync(path.join(home,'.pacer')).sort(),before);
 assert.deepEqual(off.view(),{enabled:false,server:'https://team.example',member:'alice',hasToken:true,problem:''});
 // The same member with team mode on does send, so the recorder above would have seen a call.
 tm.saveSettings({enabled:true,server:'https://team.example',member:'alice'});
 assert.equal(await sharer({home,fetch:net.fetch,settle:0}).reading(both,now),true);
 assert.equal(net.calls.length,1);
});

async function call(server,method,route,token,body){
 const r=await fetch(server.url+route,{method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:body&&JSON.stringify(body)});
 const data=await r.json();
 assert.ok(r.ok,method+' '+route+': '+JSON.stringify(data));
 return data;
}
// A local sync server with member alice, whose made-up token is saved in a temporary home's protected storage.
async function joined(t,{fetch}={}){
 const server=await startServer({adminToken});
 t.after(()=>server.close());
 const token=(await call(server,'POST','/v1/members',adminToken,{name:'alice'})).token;
 const home=tempHome(t),tm=team({home});
 tm.saveSettings({enabled:true,server:server.url,member:'alice'});
 tm.token.save(token);
 const logs=[];
 return {server,token,home,logs,share:sharer({home,fetch,log:m=>logs.push(m),settle:0})};
}
const received=async server=>(await call(server,'GET','/v1/snapshots/alice',adminToken)).snapshot;
// Team mode on with a stand-in token store, for the timing cases.
function member(t,{saved='made-up-saved-token-0001',settle=0,answer}={}){
 const home=tempHome(t),net=recorder(answer),store=secrets(saved),logs=[];
 team({home}).saveSettings({enabled:true,server:'https://team.example',member:'alice'});
 return {home,net,store,logs,share:sharer({home,fetch:net.fetch,log:m=>logs.push(m),settle,secrets:store})};
}

test('with team mode on, a reading sends the snapshot to the sync server',{skip:!windows},async t=>{
 const {server,share,logs}=await joined(t),now=Date.now();
 assert.equal(await received(server),null);
 const pending=share.reading(both,now);
 assert.ok(pending instanceof Promise,'the send runs in the background');
 assert.equal(await pending,true);
 const got=await received(server);
 assert.equal(got.version,1);
 assert.equal(got.reportedAt,new Date(now).toISOString());
 assert.deepEqual(got.data.report.accounts.map(a=>a.name),['Codex','Claude']);
 assert.equal(got.data.report.preferences.handoff,'proceed');
 assert.deepEqual(logs,[]);
});

test('the app sends at most once a minute, however often it reads',async t=>{
 const {net,share}=member(t),now=Date.now();
 const done=[];
 for(const at of [0,15,30,45,59,60,75,119,120].map(s=>now+s*1000)){
  const pending=share.reading(both,at);
  if(pending&&await pending)done.push((at-now)/1000);
 }
 assert.deepEqual(done,[0,60,120]);
 assert.equal(sent(net.calls.at(-1)).reportedAt,new Date(now+120000).toISOString());
 // A reading while a send is still in flight starts no second send.
 const first=share.reading(both,now+180000);
 assert.equal(share.reading(both,now+250000),null);
 assert.equal(await first,true);
});

test('the send waits for the rest of the reading round and uses the latest readings',async t=>{
 const {net,share}=member(t,{settle:60}),now=Date.now();
 const pending=share.reading(source(['Codex']),now);
 await new Promise(r=>setTimeout(r,20));
 assert.equal(share.reading(both,now+20),null,'the readings of one round start one send');
 assert.equal(await pending,true);
 assert.equal(net.calls.length,1);
 assert.deepEqual(sent(net.calls[0]).data.report.accounts.map(a=>a.name),['Codex','Claude']);
});

test('a network failure is logged quietly, never thrown, and the next due reading tries again',{skip:!windows},async t=>{
 let down=true;
 const flaky=async(url,init)=>{if(down)throw TypeError('fetch failed');return fetch(url,init)};
 const {server,share,logs,token}=await joined(t,{fetch:flaky}),now=Date.now();
 assert.equal(await share.reading(both,now),false);
 assert.equal(logs.length,1);
 assert.match(logs[0],/not sent/);
 assert.ok(!logs[0].includes(token),'the log never holds the token');
 assert.equal(share.reading(both,now+30000),null,'no retry inside the minute');
 assert.equal(share.view().problem,'','a network failure is not a settings problem');
 down=false;
 assert.equal(await share.reading(both,now+60000),true,'the retry failed; logs: '+logs.join(' | '));
 assert.equal((await received(server)).reportedAt,new Date(now+60000).toISOString());
});

test('a refused token stops the sends and shows a problem until the team settings change',async t=>{
 for(const [status,body,code] of [[401,{error:'unauthorized'},/refused this member token/],[404,{error:'unknown_member',message:'No member alice.'},/No member alice/],
  [400,{error:'invalid',message:'The snapshot is not valid.'},/not valid/]]){
  let refuse=true;
  const {net,share,logs}=member(t,{answer:()=>refuse?new Response(JSON.stringify(body),{status}):new Response('{"ok":true}',{status:200})});
  const now=Date.now();
  assert.equal(await share.reading(both,now),false);
  assert.match(share.view().problem,code);
  assert.match(share.view().problem,/stopped sending until you save the team settings again/);
  assert.equal(logs.length,1);
  for(const later of [1,2,10].map(m=>now+m*minute))assert.equal(share.reading(both,later),null);
  assert.equal(net.calls.length,1);
  refuse=false;
  await share.apply({enabled:true,server:'https://team.example',member:'alice',token:'made-up-new-token-0002'},command);
  assert.equal(share.view().problem,'');
  assert.equal(await share.reading(both,now+11*minute),true);
  assert.equal(net.calls.at(-1).init.headers.authorization,'Bearer made-up-new-token-0002');
 }
});

test('a clock more than 5 minutes fast shows a problem, keeps trying once a minute and clears after a send succeeds',{skip:!windows},async t=>{
 let down=false;
 const flaky=async(url,init)=>{if(down)throw TypeError('fetch failed');return fetch(url,init)};
 const {server,share,logs}=await joined(t,{fetch:flaky}),now=Date.now(),fast=now+10*minute;
 assert.equal(await share.reading(both,fast),false);
 assert.match(share.view().problem,/clock/);
 assert.doesNotMatch(share.view().problem,/stopped sending|save the team settings/);
 assert.equal(share.reading(both,fast+30000),null,'still at most once a minute');
 assert.equal(await share.reading(both,fast+minute),false,'tried again, and refused again');
 down=true;
 assert.equal(await share.reading(both,fast+2*minute),false);
 assert.match(share.view().problem,/clock/,'a network failure does not show that the clock is right');
 down=false;
 assert.equal(logs.length,3);
 assert.equal(await received(server),null);
 // The clock is corrected, so the next reading's time is before the last attempt's. It is sent at once.
 assert.equal(await share.reading(both,now+1000),true,logs.join(' | '));
 assert.equal(share.view().problem,'');
 assert.equal((await received(server)).reportedAt,new Date(now+1000).toISOString());
 assert.equal(share.reading(both,now+31000),null);
 assert.ok(await share.reading(both,now+61000));
});

test('saving the team settings again unchanged retries after a refusal',{skip:!windows},async t=>{
 let refuse=true;
 const answer=(url,init)=>refuse?new Response(JSON.stringify({error:'unknown_member',message:'No member alice.'}),{status:404}):fetch(url,init);
 const {server,share}=await joined(t,{fetch:answer}),now=Date.now();
 assert.equal(await share.reading(both,now),false);
 assert.match(share.view().problem,/No member alice/);
 refuse=false;
 // The admin fixed it on the server. The member saves the same settings, with no token typed.
 const {enabled,server:address,member}=share.view();
 await share.apply({enabled,server:address,member},command);
 assert.equal(share.view().problem,'');
 assert.equal(await share.reading(both,now+minute),true);
 assert.ok(await received(server));
});

test('a token saved while the saved one is still being read is the one sent',async t=>{
 const {net,share,store}=member(t),now=Date.now();
 store.hold();
 const pending=share.reading(both,now);
 await share.apply({enabled:true,server:'https://team.example',member:'alice',token:'made-up-new-token-0003'},command);
 store.release();
 assert.equal(await pending,false,'a send started before the change is dropped');
 assert.equal(net.calls.length,0);
 assert.equal(await share.reading(both,now+minute),true);
 assert.equal(net.calls[0].init.headers.authorization,'Bearer made-up-new-token-0003');
});

test('turning team mode off during a send stops it before anything goes out',async t=>{
 const {net,share,store}=member(t),now=Date.now();
 store.hold();
 const pending=share.reading(both,now);
 await share.apply({enabled:false,server:'https://team.example',member:'alice'},command);
 store.release();
 assert.equal(await pending,false);
 assert.equal(net.calls.length,0);
});

test('team settings are saved after the other settings, and a refused team input saves nothing',async t=>{
 const home=tempHome(t),store=secrets(),share=sharer({home,fetch:recorder().fetch,secrets:store,settle:0});
 const bin=path.join(home,'.local','bin','pacer.cmd'),order=[];
 const input={enabled:true,server:'https://team.example',member:'alice',token:memberToken};
 // A bad team input refuses the save before anything else is saved.
 let rest=0;
 const save=share.applying(async()=>{rest++;order.push('rest')},command);
 await assert.rejects(save({},{team:{...input,server:'http://team.example'}}),/https/);
 assert.equal(rest,0);
 // A failure saving the other settings leaves team mode, the token and the command untouched.
 const failing=share.applying(async()=>{throw Error('locked')},command);
 await assert.rejects(failing({},{team:input}),/locked/);
 assert.equal(fs.existsSync(path.join(home,'.pacer','team.local.json')),false);
 assert.equal(store.saved,null);
 assert.equal(fs.existsSync(bin),false);
 // A good save: the other settings first, then team mode.
 const value={providers:['Codex']};
 const passed=share.applying(async v=>{assert.equal(v,value);order.push('rest, team '+(share.view().enabled?'on':'off'))},command);
 await passed(value,{team:input});
 assert.deepEqual(order,['rest, team off']);
 assert.equal(share.view().enabled,true);
 assert.equal(store.saved,memberToken);
 assert.ok(fs.existsSync(bin));
 // Without team input only the other settings are saved.
 await passed(value,undefined);
 assert.deepEqual(order,['rest, team off','rest, team on']);
 assert.equal(share.view().enabled,true);
});

test('saving team settings keeps the token only in protected storage and installs the pacer command',{skip:!windows},async t=>{
 const home=tempHome(t),logs=[],net=recorder();
 const share=sharer({home,fetch:net.fetch,log:m=>logs.push(m),settle:0});
 const bin=path.join(home,'.local','bin','pacer.cmd');
 await assert.rejects(share.apply({enabled:true,server:'https://team.example',member:'alice'},command),/member token/);
 await assert.rejects(share.apply({enabled:true,server:'http://team.example',member:'alice',token:memberToken},command),/https/);
 await assert.rejects(share.apply({enabled:true,server:'https://team.example',member:'Al.ice',token:memberToken},command),/no dots/);
 assert.equal(fs.existsSync(bin),false,'nothing is installed for a refused save');
 const view=await share.apply({enabled:true,server:'https://team.example/',member:'Alice',token:memberToken},command);
 assert.deepEqual(view,{enabled:true,server:'https://team.example',member:'alice',hasToken:true,problem:''});
 assert.ok(fs.existsSync(bin),'turning team mode on installs the command');
 assert.equal(fs.existsSync(path.join(home,'.claude')),false,'without linking any agent');
 assert.equal(team({home}).token.read(),memberToken,'the CLI reads the same token');
 // The token is in no plain-text file under the home folder, and not in the view Settings receives.
 const files=fs.readdirSync(home,{recursive:true}).map(f=>path.join(home,f)).filter(f=>fs.statSync(f).isFile());
 assert.ok(files.length>3);
 for(const file of files)assert.ok(!fs.readFileSync(file,'latin1').includes(memberToken),file);
 assert.ok(!JSON.stringify(view).includes(memberToken));
 // The token entered is kept in memory, so sends need no secure-store read.
 assert.equal(await share.reading(both,Date.now()),true);
 assert.equal(net.calls[0].init.headers.authorization,'Bearer '+memberToken);
 // Saving again without a token keeps the saved one. Turning team mode off removes the command it installed.
 assert.equal((await share.apply({enabled:true,server:'https://team.example',member:'alice'},command)).hasToken,true);
 const off=await share.apply({enabled:false,server:'https://team.example',member:'alice'},command);
 assert.deepEqual(off,{enabled:false,server:'https://team.example',member:'alice',hasToken:true,problem:''});
 assert.equal(fs.existsSync(bin),false);
 assert.equal(share.reading(both,Date.now()+5*minute),null);
 assert.equal(net.calls.length,1);
 assert.deepEqual(logs,[]);
});
test('saved decisions never leave this computer: the team snapshot is the same with and without them',t=>{
 const now=Math.floor(Date.now()/minute)*minute,home=tempHome(t),data=JSON.stringify,dashboard=['Codex','Claude'].map(n=>fixture(n,'weighted',now)),{decisions}=require(path.join(app,'agents/decisions.cjs'));
 const made=()=>{
  const full=bridge({home}).full(settings(),dashboard,now);
  return snapshot({report:full,history:claudeHistory(home,now).daily(settings().schedule,settings().providers,now)});
 };
 const before=data(made()),dir=path.join(home,'.pacer');
 fs.mkdirSync(dir,{recursive:true});
 const saved=decisions(dir).save({text:'Private words of the user',agent:'claude',ends:'never',option:'more'},{report:bridge({home}).full(settings(),dashboard,now),now});
 assert.equal(decisions(dir).list({now}).decisions.length,1);
 const after=data(made());
 assert.equal(after,before);assert.ok(!after.includes(saved.id)&&!after.includes('Private words')&&!/decision/i.test(after));
});
