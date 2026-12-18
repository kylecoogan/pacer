'use strict';
// The desktop app's side of team mode: the snapshot it sends after readings, at the same seam as the local
// agent report (agent-bridge.test.cjs). Every Pacer path points at a temporary home folder, and every token is
// made up.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {fixture}=require('../fixtures/weighted-fixtures.cjs');
const app=path.resolve(__dirname,'../../build/app');
const {sharer,snapshot}=require(path.join(app,'team/team-share.cjs'));
const {team}=require(path.join(app,'team/team.cjs'));
const {startServer}=require('../../server/local.cjs');
const windows=process.platform==='win32';
const adminToken='made-up-admin-token-0123456789',memberToken='made-up-member-token-abc123';
const {History}=require(path.join(app,'usage/weekly-history-store.cjs'));
const Setup=require(path.join(app,'settings/setup.cjs'));
const hour=3600000,day=24*hour,minute=60000;
const schedule={timezone:'America/Los_Angeles',startHour:8,endHour:24,weekdayWeights:[1,1,1,1,1,1,1]};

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
 const home=tempHome(t),now=Math.floor(Date.now()/minute)*minute;
 const dashboard=['Codex','Claude','Gemini'].map(n=>fixture(n==='Gemini'?'Claude':n,'weighted',now)).map((d,i)=>i===2?{...d,name:'Gemini'}:d);
 const body=snapshot({settings:settings(),dashboard,history:claudeHistory(home,now).daily(schedule,now),now});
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

test('history is trimmed, oldest days first, so the snapshot stays within 64 KB',()=>{
 const now=Date.parse('2027-10-13T20:00:00Z'),dashboard=['Codex','Claude'].map(n=>fixture(n,'weighted',now));
 const history=Array.from({length:2000},(_,i)=>({provider:'Claude',day:'d'+i,start:new Date(now-(2000-i)*minute).toISOString(),
  end:new Date(now-(1999-i)*minute).toISOString(),weekResetAt:new Date(now+day).toISOString(),budget:10,used:5,status:'complete'}));
 const body=snapshot({settings:settings(),dashboard,history,now});
 const size=Buffer.byteLength(JSON.stringify(body));
 assert.ok(size<=64*1024&&size>48*1024,'fills most of the limit: '+size);
 assert.ok(body.data.history.length<2000);
 assert.equal(body.data.history.at(-1).day,'d1999','the newest day is kept');
 assert.deepEqual(body.data.report.accounts.map(a=>a.name),['Codex','Claude'],'the report is never trimmed');
});

// A fetch that records every call and answers like the sync server would.
function recorder(answer=()=>new Response(JSON.stringify({ok:true}),{status:200})){
 const calls=[];
 const fetch=async(url,init)=>{calls.push({url,init});return answer(url,init)};
 return {calls,fetch};
}
const source=now=>({settings:settings(),dashboard:['Codex','Claude'].map(n=>fixture(n,'weighted',now)),history:[]});

test('with team mode off, readings make no network call and write nothing',{skip:!windows},async t=>{
 const home=tempHome(t),net=recorder(),now=Date.now();
 const fresh=sharer({home,fetch:net.fetch});
 for(let i=0;i<5;i++)assert.equal(fresh.reading(source,now+i*2*minute),null);
 assert.equal(fs.existsSync(path.join(home,'.pacer')),false,'a new user has no team files');
 // A member who has set up team mode and switched it off: address, name and token are all saved.
 const tm=team({home});
 tm.saveSettings({enabled:false,server:'https://team.example',member:'alice'});
 tm.token.save(memberToken);
 const before=fs.readdirSync(path.join(home,'.pacer')).sort();
 const off=sharer({home,fetch:net.fetch});
 for(let i=0;i<5;i++)assert.equal(off.reading(source,now+i*2*minute),null);
 assert.equal(net.calls.length,0);
 assert.deepEqual(fs.readdirSync(path.join(home,'.pacer')).sort(),before);
 assert.deepEqual(off.view(),{enabled:false,server:'https://team.example',member:'alice',hasToken:true});
 // The same member with team mode on does send, so the recorder above would have seen a call.
 tm.saveSettings({enabled:true,server:'https://team.example',member:'alice'});
 assert.equal(await sharer({home,fetch:net.fetch}).reading(source,now),true);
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
 return {server,token,home,logs,share:sharer({home,fetch,log:m=>logs.push(m)})};
}
const received=async server=>(await call(server,'GET','/v1/snapshots/alice',adminToken)).snapshot;

test('with team mode on, a reading sends the snapshot to the sync server',{skip:!windows},async t=>{
 const {server,share,logs}=await joined(t),now=Date.now();
 assert.equal(await received(server),null);
 const pending=share.reading(source,now);
 assert.ok(pending instanceof Promise,'the send runs in the background');
 assert.equal(await pending,true);
 const got=await received(server);
 assert.equal(got.version,1);
 assert.equal(got.reportedAt,new Date(now).toISOString());
 assert.deepEqual(got.data.report.accounts.map(a=>a.name),['Codex','Claude']);
 assert.equal(got.data.report.preferences.handoff,'proceed');
 assert.deepEqual(logs,[]);
});

test('the app sends at most once a minute, however often it reads',{skip:!windows},async t=>{
 const {server,share}=await joined(t),now=Date.now();
 const sent=[];
 for(const at of [0,15,30,45,59,60,75,119,120].map(s=>now+s*1000)){
  const pending=share.reading(source,at);
  if(pending&&await pending)sent.push((at-now)/1000);
 }
 assert.deepEqual(sent,[0,60,120]);
 assert.equal((await received(server)).reportedAt,new Date(now+120000).toISOString());
 // A reading while a send is still in flight starts no second send.
 const first=share.reading(source,now+180000);
 assert.equal(share.reading(source,now+250000),null);
 assert.equal(await first,true);
});

test('a network failure is logged quietly, never thrown, and the next due reading tries again',{skip:!windows},async t=>{
 let down=true;
 const flaky=async(url,init)=>{if(down)throw TypeError('fetch failed');return fetch(url,init)};
 const {server,share,logs,token}=await joined(t,{fetch:flaky}),now=Date.now();
 assert.equal(await share.reading(source,now),false);
 assert.equal(logs.length,1);
 assert.match(logs[0],/not sent/);
 assert.ok(!logs[0].includes(token),'the log never holds the token');
 assert.equal(share.reading(source,now+30000),null,'no retry inside the minute');
 down=false;
 assert.equal(await share.reading(source,now+60000),true);
 assert.equal((await received(server)).reportedAt,new Date(now+60000).toISOString());
 // A refused token is also logged, not thrown.
 await call(server,'DELETE','/v1/members/alice/token',adminToken);
 assert.equal(await share.reading(source,now+120000),false);
 assert.equal(logs.length,2);
});

test('saving team settings keeps the token only in protected storage and installs the pacer command',{skip:!windows},async t=>{
 const home=tempHome(t),logs=[],net=recorder();
 const share=sharer({home,fetch:net.fetch,log:m=>logs.push(m)});
 const options={node:process.execPath,cli:path.join(app,'agents','agent-cli.cjs')};
 const bin=path.join(home,'.local','bin','pacer.cmd');
 await assert.rejects(share.apply({enabled:true,server:'https://team.example',member:'alice'},options),/member token/);
 await assert.rejects(share.apply({enabled:true,server:'http://team.example',member:'alice',token:memberToken},options),/https/);
 await assert.rejects(share.apply({enabled:true,server:'https://team.example',member:'Al.ice',token:memberToken},options),/no dots/);
 assert.equal(fs.existsSync(bin),false,'nothing is installed for a refused save');
 const view=await share.apply({enabled:true,server:'https://team.example/',member:'Alice',token:memberToken},options);
 assert.deepEqual(view,{enabled:true,server:'https://team.example',member:'alice',hasToken:true});
 assert.ok(fs.existsSync(bin),'turning team mode on installs the command');
 assert.equal(fs.existsSync(path.join(home,'.claude')),false,'without linking any agent');
 assert.equal(team({home}).token.read(),memberToken,'the CLI reads the same token');
 // The token is in no plain-text file under the home folder, and not in the view Settings receives.
 const files=fs.readdirSync(home,{recursive:true}).map(f=>path.join(home,f)).filter(f=>fs.statSync(f).isFile());
 assert.ok(files.length>3);
 for(const file of files)assert.ok(!fs.readFileSync(file,'latin1').includes(memberToken),file);
 assert.ok(!JSON.stringify(view).includes(memberToken));
 // The token entered is kept in memory, so sends need no secure-store read.
 assert.equal(await share.reading(source,Date.now()),true);
 assert.equal(net.calls[0].init.headers.authorization,'Bearer '+memberToken);
 // Saving again without a token keeps the saved one. Turning team mode off removes the command it installed.
 assert.equal((await share.apply({enabled:true,server:'https://team.example',member:'alice'},options)).hasToken,true);
 const off=await share.apply({enabled:false,server:'https://team.example',member:'alice'},options);
 assert.deepEqual(off,{enabled:false,server:'https://team.example',member:'alice',hasToken:true});
 assert.equal(fs.existsSync(bin),false);
 assert.equal(share.reading(source,Date.now()+5*minute),null);
 assert.equal(net.calls.length,1);
 assert.deepEqual(logs,[]);
});
