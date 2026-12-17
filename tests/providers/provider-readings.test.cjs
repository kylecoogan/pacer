'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{Store}=require('../../build/app/providers/provider-readings.cjs'),History=require('../../build/app/usage/reading-history.js'),State=require('../../build/app/usage/dashboard-state.js'),Display=require('../../build/app/usage/display-state.js'),Full=require('../../build/app/usage/fullscreen-model.js');
const now=Date.parse('2026-10-07T20:00:00Z'),iso=t=>new Date(t).toISOString(),reset=iso(now+3*86400000);
const WeeklyHistory=require('../../build/app/usage/weekly-history-store.cjs'),Series=require('../../build/app/pace/weekly-series.js');
function raw(name='Claude',time=now-60000,left=40){
 const latest={limitId:name==='Codex'?'codex':'claude',slot:name==='Codex'?'primary':'seven_day',observedAt:iso(time),startAt:iso(now-4*86400000),resetAt:reset};
 const pace={latest,remaining:left,used:100-left,budget:{status:'budget',today:8,usedToday:4,allocation:12,periodEnd:iso(now+8*3600000),basis:'fixture morning observation'},activePreferences:{startHour:8,endHour:24,timezone:'America/Los_Angeles'},remainingActiveHours:64,totalActiveHours:112};
 if(name==='Codex')return {automatic:true,lastSuccess:iso(time),snapshot:{observedAt:iso(time),result:{rateLimitResetCredits:{availableCount:2}}},pace:[pace]};
 return {access:{numeric:true},source:{lastReceivedAt:iso(time)},reader:{state:'idle',sessionRunning:false},windows:[{slot:'seven_day',numeric:true,remaining:left,resetAt:reset,budget:pace.budget,pace}],settings:pace.activePreferences};
}
function shown(pair,time=now){return History.model(Display.current(pair.model,time));}
test('normal and delayed refresh keep one complete previous successful reading and its timestamp',()=>{for(const name of ['Codex','Claude']){const s=new Store(),a=s.update(name,raw(name),now),pending=s.begin(name,now+1000);assert.equal(pending.model.daily,a.model.daily);assert.equal(pending.model.weeklyRemaining,40);assert.equal(pending.dashboard.windows[0].remaining,40);assert.equal(pending.model.observedAt,iso(now-60000));assert.equal(pending.dashboard.observedAt,iso(now-60000));assert.equal(pending.model.collection.state,'refreshing');assert.match(History.label(pending.model,now+5000).text,/Checking.*1m ago/);assert.equal(s.view(name,now+120000).model.observedAt,iso(now-60000));}});
test('Claude reader starting with numeric false never erases the last good values',()=>{const s=new Store();s.update('Claude',raw(),now);const blocked=raw();blocked.access={numeric:false,status:'starting',reason:'Checking'};blocked.reader={state:'starting',sessionRunning:true};blocked.windows[0].numeric=false;blocked.windows[0].budget.status='stale';const a=s.update('Claude',blocked,now+1000);assert.equal(a.model.daily,8);assert.equal(a.model.weeklyRemaining,40);assert.equal(a.dashboard.windows[0].budget.status,'budget');assert.equal(a.model.observedAt,iso(now-60000));assert.equal(a.model.collection.state,'refreshing');});
test('failed, closed and paused refresh retains historical values and suppresses current guidance',()=>{for(const bad of [null,{error:'failed'},{paused:true}]){const s=new Store();s.update('Claude',raw(),now);const pair=s.update('Claude',bad,now+1000),m=shown(pair),full=Full.view(pair.dashboard,now);assert.equal(m.daily,8);assert.equal(m.weeklyRemaining,40);assert.equal(m.observedAt,iso(now-60000));assert.equal(m.historical,true);assert.equal(full.available,false);assert.equal(full.historical,true);assert.equal(full.hero.value,8);assert.equal(full.week.remaining,40);assert.equal(full.pace,null);assert.match(full.freshness,/failed|offline|Paused/);}});
test('repeated refresh and subsequent success atomically replace all values and source timestamps',()=>{const s=new Store();s.update('Claude',raw(),now);for(let i=1;i<=3;i++){s.begin('Claude',now+i*1000);s.update('Claude',{error:'failed'},now+i*1000);assert.equal(shown(s.view('Claude')).weeklyRemaining,40);}const next=raw('Claude',now+5000,35);next.windows[0].budget={...next.windows[0].budget,today:3,usedToday:9};next.windows[0].pace.budget=next.windows[0].budget;const pair=s.update('Claude',next,now+6000);assert.equal(pair.model.weeklyRemaining,35);assert.equal(pair.model.daily,3);assert.equal(pair.model.usedToday,9);assert.equal(pair.model.observedAt,iso(now+5000));assert.equal(pair.dashboard.windows[0].remaining,35);assert.equal(pair.dashboard.windows[0].budget.usedToday,9);assert.equal(pair.dashboard.windows[0].observedAt,pair.model.observedAt);assert.equal(pair.model.collection.state,'connected');});
test('stale readings remain visibly historical without fresh forecasts or a renewed budget',()=>{const s=new Store();s.update('Claude',raw(),now);const time=now+16*60000,pair=s.begin('Claude',time),m=shown(pair,time),p=State.current(pair.dashboard,time),full=Full.view(p,time);assert.equal(m.weeklyRemaining,40);assert.equal(m.daily,8);assert.equal(m.status,'stale');assert.equal(m.historical,true);assert.match(History.label(m,time).text,/Stale.*17m ago/);assert.equal(p.windows[0].numeric,false);assert.equal(full.available,false);assert.equal(full.week.remaining,40);assert.equal(full.pace,null);assert.equal(pair.model.observedAt,iso(now-60000));});
test('ended windows preserve the previous window as history and cannot create a new allowance',()=>{const s=new Store();s.update('Claude',raw(),now);const time=Date.parse(reset),pair=s.view('Claude',time),m=shown(pair,time),full=Full.view(pair.dashboard,time);assert.equal(m.status,'reset');assert.equal(m.historical,true);assert.equal(m.weeklyRemaining,40);assert.equal(m.resetAt,reset);assert.equal(full.available,false);assert.equal(full.week.wakeDays,null);assert.match(full.freshness,/Window ended/);assert.equal(full.pace,null);});
test('initial no-data startup stays unknown and a future or regressive reading cannot refresh the display',()=>{const s=new Store();let a=s.begin('Claude',now);assert.equal(a.model.daily,null);assert.equal(a.model.lastKnown,undefined);s.update('Claude',raw(),now);for(const candidate of [raw('Claude',now+1000,0),raw('Claude',now-120000,0)]){a=s.update('Claude',candidate,now);assert.equal(shown(a).weeklyRemaining,40);assert.equal(a.model.observedAt,iso(now-60000));assert.equal(a.model.collection.state,'error');}});
test('invalid partial data cannot mix an old quota and a new timestamp or budget',()=>{const s=new Store();s.update('Claude',raw(),now);const broken=raw('Claude',now,20);broken.windows[0].pace.latest.observedAt=iso(now-30000);const pair=s.update('Claude',broken,now);assert.equal(shown(pair).weeklyRemaining,40);assert.equal(shown(pair).daily,8);assert.equal(pair.model.observedAt,iso(now-60000));assert.equal(pair.dashboard.windows[0].observedAt,iso(now-60000));});
test('provider replacement is independent and source objects and returned snapshots are isolated',()=>{const s=new Store(),input=raw(),before=JSON.stringify(input);s.update('Claude',input,now);s.update('Codex',raw('Codex'),now);input.windows[0].remaining=0;const a=s.view('Claude');a.model.weeklyRemaining=0;a.dashboard.windows[0].lastKnown.remaining=0;s.update('Codex',{error:'failed'},now);assert.equal(s.view('Claude').model.weeklyRemaining,40);assert.equal(s.view('Claude').dashboard.windows[0].lastKnown.remaining,40);assert.equal(before.includes('"remaining":40'),true);assert.equal(s.view('Codex').model.manualResets.remaining,2);});
test('conflicting daily data in one response is rejected as a whole instead of mixing views',()=>{const s=new Store();s.update('Claude',raw(),now);const broken=raw('Claude',now,35);broken.windows[0].budget={...broken.windows[0].budget,today:3,usedToday:9};const pair=s.update('Claude',broken,now);assert.equal(shown(pair).weeklyRemaining,40);assert.equal(shown(pair).daily,8);assert.equal(pair.dashboard.windows[0].lastKnown.budget.usedToday,4);assert.equal(pair.model.observedAt,iso(now-60000));assert.equal(pair.model.collection.state,'error');});

function signedOut(){return {access:{numeric:false,status:'user-action',reason:'The official CLI reports "Not logged in".'},reader:{state:'user-action',actionRequired:'sign-in',sessionRunning:false},windows:[]};}

test('signed-out startup uses genuine archive time without making an ended allowance current',()=>{
 const history=new WeeklyHistory.History(),row=Series.sample('Claude',{...raw().windows[0].pace.latest,source:'Official Claude Code /usage UI',usedPercent:60});history.records.set(Series.rowKey(row),row);
 const time=Date.parse(reset)+3600000,s=new Store({history}),pair=s.update('Claude',signedOut(),time),label=History.label(pair.model,time),full=Full.view(pair.dashboard,time);
 assert.equal(pair.model.collection.actionRequired,'sign-in');assert.equal(pair.model.collection.sourceObservedAt,row.observedAt);assert.equal(pair.model.collection.hasLastGood,false);assert.equal(pair.model.daily,null);assert.equal(pair.model.weeklyRemaining,null);assert.equal(pair.model.lastKnown,undefined);assert.equal(pair.dashboard.windows.length,0);assert.equal(full.available,false);assert.equal(full.hero.value,null);assert.equal(full.week,null);assert.equal(full.pace,null);assert.match(label.text,new RegExp('Sign-in required.*'+Math.floor((time-Date.parse(row.observedAt))/60000)+'m ago'));assert.equal(Series.view(pair.dashboard,time).ended,true);
});

test('known sign-in failure remains actionable during polling and suppresses current guidance',()=>{
 const s=new Store();s.update('Claude',raw(),now);s.update('Claude',signedOut(),now+1000);
 for(const pair of [s.begin('Claude',now+2000),s.update('Claude',{reader:{state:'starting',sessionRunning:true},access:{numeric:false}},now+3000)]){assert.equal(pair.model.collection.actionRequired,'sign-in');assert.equal(pair.dashboard.windows[0].numeric,false);assert.equal(pair.model.daily,null);assert.equal(shown(pair).daily,8);const full=Full.view(pair.dashboard,now+3000);assert.equal(full.available,false);assert.equal(full.pace,null);assert.match(full.headline,/sign-in required/);assert.match(full.freshness,/Sign-in required/);assert.match(full.reason,/\/login/);assert.equal(pair.model.observedAt,iso(now-60000));}
});

test('a complete fresh source response clears sign-in status and atomically restores the quota tuple',()=>{
 const s=new Store();s.update('Claude',raw(),now);s.update('Claude',signedOut(),now+1000);const next=raw('Claude',now+5000,35);next.windows[0].budget={...next.windows[0].budget,today:3,usedToday:9};next.windows[0].pace.budget=next.windows[0].budget;
 const pair=s.update('Claude',next,now+6000);assert.equal(pair.model.collection.actionRequired,undefined);assert.equal(pair.model.collection.state,'connected');assert.equal(pair.model.weeklyRemaining,35);assert.equal(pair.model.daily,3);assert.equal(pair.model.usedToday,9);assert.equal(pair.model.observedAt,iso(now+5000));assert.equal(pair.dashboard.windows[0].numeric,true);assert.doesNotMatch(Full.view(pair.dashboard,now+6000).headline,/sign-in/);
});


test('Codex source loss immediately marks saved quota and reset credits stale until a good read',()=>{
 const source=raw('Codex'), store=new Store();
 store.update('Codex',source,now);
 for(const failure of [null,{error:'quota unavailable'},{paused:true}]){
  const failed=store.update('Codex',failure,now+1000);
  for(const result of [failed,store.begin('Codex',now+2000)]){
   const label=History.label(result.model,now+2000);
   assert.equal(label.state,'stale');
   assert.match(label.text,/last refresh/i);
   assert.ok(label.reason.includes(source.lastSuccess));
   assert.equal(shown(result).historical,true);
   assert.equal(shown(result).weeklyRemaining,40);
   assert.equal(Full.view(result.dashboard,now+2000).manualResets.status,'stale');
   assert.equal(result.model.manualResets.status,'stale');
  }
 }
 const next=store.update('Codex',raw('Codex',now+3000,39),now+4000);
 assert.equal(next.model.weeklyRemaining,39);
 assert.equal(next.model.manualResets.status,'available');
 assert.equal(next.model.collection.sourceObservedAt,iso(now+3000));
});
test('an offline restart displays the last official receipt even before a complete reading is available',()=>{
 const store=new Store(),expired=raw('Codex',now-20*60000);
 const failed=store.update('Codex',{...expired,error:'quota unavailable'},now);
 for(const result of [failed,store.update('Codex',null,now+1000)]){
  assert.equal(result.model.collection.sourceObservedAt,expired.lastSuccess);
  assert.equal(result.model.weeklyRemaining,null);
  assert.match(History.label(result.model,now+1000).text,/Stale.*last refresh/);
 }
});

test('Codex does not confirm a weekly observation that differs from the official receipt',()=>{
 const store=new Store(), source=raw('Codex');
 store.update('Codex',source,now);
 const inconsistent=raw('Codex',now+1000,20);
 inconsistent.pace[0].latest.observedAt=source.lastSuccess;
 const result=store.update('Codex',inconsistent,now+2000);
 assert.equal(shown(result).weeklyRemaining,40);
 assert.equal(History.label(result.model,now+2000).state,'stale');
});

test('legacy sign-in diagnostics are recognized while setup and other provider failures stay distinct',()=>{
 const s=new Store(),legacy=signedOut();delete legacy.reader.actionRequired;assert.equal(s.update('Claude',legacy,now).model.collection.actionRequired,'sign-in');
 const setup={access:{numeric:false,status:'user-action',reason:'Interactive initial setup required.'},reader:{state:'user-action',actionRequired:'setup'},windows:[]};assert.equal(s.update('Claude',setup,now).model.collection.actionRequired,undefined);assert.equal(s.update('Codex',legacy,now).model.collection.actionRequired,undefined);
});
