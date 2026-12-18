'use strict';
// A good reading answers agents until it is 15 minutes old or its window resets, whatever a later check does.
const test=require('node:test'),assert=require('node:assert/strict');
const os=require('node:os'),fs=require('node:fs'),path=require('node:path');
const {raw,reset,week}=require('../fixtures/reset-fixtures.cjs');
const {Store}=require('../../build/app/providers/provider-readings.cjs');
const {create}=require('../../build/app/agents/agent-bridge.cjs');
const {plan,handoff}=require('../../build/app/agents/agent-advice.cjs');
const minute=60000,hour=60*minute,start=reset+12*hour;
// A Claude collector answer. Give null for a limit to leave it off the screen.
function claude(at,{weekly=20,session=30,fable=40,end=reset+week,sessionEnd=start+3*hour}={}){
 const input=raw('Claude',at,end,weekly);
 for(const [slot,used,until] of [['five_hour',session,sessionEnd],['seven_day_fable',fable,end]]){
  if(used===null)continue;
  const limit=raw('Claude',at,until,used).windows[0];
  limit.slot=limit.pace.latest.slot=slot;limit.budget=null;
  input.windows.push(limit);
 }
 return input;
}
const expired={access:{numeric:false,status:'user-action',reason:'Not logged in',actionRequired:'sign-in'},
 reader:{state:'user-action',reason:'Not logged in',actionRequired:'sign-in'},windows:[]};
function pacer(t,name='Claude'){
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer readings '));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const store=new Store(),settings={providers:[name],agents:{enabled:true}};
 let bridge=create({home}),pair;
 return {
  store,home,
  restart(){bridge=create({home})},
  read(answer,at){store.begin(name,at);pair=store.update(name,answer,at);return this.report(at)},
  begin(at){pair=store.begin(name,at);return this.report(at)},
  report:at=>bridge.full(settings,[pair.dashboard],at)
 };
}
const ask=(report,at,options={})=>plan(report,{provider:'Claude',mode:'autonomous',...options},at);
const row=answer=>answer.providers[0];

const failures={
 'a collector that does not answer in time':()=>null,
 'a failed official read':at=>({...claude(at-5*minute),error:'Usage data could not be validated.'}),
 'a cached usage screen':()=>({access:{numeric:false,status:'cached',reason:'cached'},reader:{state:'cached'},windows:[]})
};
for(const [name,answer] of Object.entries(failures))test('a 5-minute-old reading still answers agents after '+name,t=>{
 const p=pacer(t),at=start+5*minute;
 p.read(claude(start),start);
 const result=ask(p.read(answer(at),at),at);
 assert.notEqual(result.reason,'no-current-reading');
 assert.equal(row(result).weekLeft,80);
 assert.equal(row(result).session.left,70);
 assert.equal(row(result).fable.left,60);
 assert.equal(Date.parse(row(result).asOf),start,'the reading keeps its own time');
 assert.equal(row(ask(p.begin(at+minute),at+minute)).weekLeft,80,'also while the next check runs');
 const old=start+15*minute+1;
 assert.equal(ask(p.read(answer(old),old),old).action,'verify','the reading ends at its own age');
});
test('an omitted Fable limit keeps its own value and time until it is 15 minutes old',t=>{
 const p=pacer(t),fable={model:'fable'};
 p.read(claude(start),start);
 const at=start+5*minute,first=ask(p.read(claude(at,{fable:null}),at),at,fable);
 assert.notEqual(first.reason,'fable-unverified');
 assert.equal(row(first).fable.left,60);
 assert.equal(Date.parse(row(first).fable.asOf),start);
 p.restart();
 const later=start+14*minute;
 assert.equal(row(ask(p.read(claude(later,{fable:null}),later),later,fable)).fable.left,60,'after a restart and a second omission');
 const old=start+16*minute,report=p.read(claude(old,{fable:null}),old);
 assert.equal(ask(report,old,fable).reason,'fable-unverified');
 assert.equal(handoff(report,fable,old).handoff,false);
});
test('an omitted limit that was at 0 blocks until its reset, however old it is',t=>{
 const p=pacer(t);
 p.read(claude(start,{session:100}),start);
 for(const after of [5,40,170]){
  const at=start+after*minute,answer=ask(p.read(claude(at,{session:null}),at),at);
  assert.equal(answer.reason,'five-hour-limit',after+' min later');
  assert.equal(answer.action,'pause');
 }
 const at=start+3*hour+minute;
 assert.notEqual(ask(p.read(claude(at,{session:null}),at),at).reason,'five-hour-limit','after the reset');
});
test('an expired sign-in overrides a young reading and is the only thing to ask the user for',t=>{
 const p=pacer(t),at=start+5*minute;
 p.read(claude(start),start);
 const reason='The official CLI reports "Not logged in".';
 const result=ask(p.read({access:{numeric:false,status:'user-action',reason,actionRequired:'sign-in'},reader:{state:'user-action',reason,actionRequired:'sign-in'},windows:[]},at),at);
 assert.deepEqual([result.action,result.reason,result.problem],['verify','sign-in','sign-in']);
 assert.match(result.message,/Ask the user to sign in to Claude Code again/);
 assert.equal(result.lastKnown.weekLeft,80);assert.equal(result.lastKnown.ageSeconds,300);
 const back=at+minute;
 const again=ask(p.read(claude(back),back),back);
 assert.notEqual(again.reason,'sign-in');assert.equal(row(again).weekLeft,80,'signing in again clears it');
});
test('a newer reading and a reset override an earlier one',t=>{
 const p=pacer(t);
 p.read(claude(start),start);
 const at=start+5*minute;
 assert.equal(ask(p.read(claude(at,{weekly:100}),at),at).reason,'weekly-limit');
 const q=pacer(t),end=start+5*minute;
 q.read(claude(start,{end}),start);
 const after=ask(q.read(null,end+1000),end+1000);
 assert.equal(after.reason,'reset-pending');
 assert.equal(after.lastKnown?.weekLeft??null,null,'numbers of an ended week are not shown as last known');
});
test('a young reading still answers after the app restarts, and an old one comes back as old numbers',t=>{
 const p=pacer(t);
 p.read(claude(start),start);
 p.restart();p.store.good.clear();
 const at=start+5*minute;
 assert.equal(row(ask(p.read(null,at),at)).weekLeft,80);
 const old=start+40*minute,result=ask(p.read(null,old),old);
 assert.deepEqual([result.action,result.old,result.problem,result.workers],['verify',true,'no-answer',0]);
 assert.equal(result.lastKnown.weekLeft,80);assert.equal(result.lastKnown.ageSeconds,40*60);
 assert.equal(row(result).weekLeft,null,'old numbers never appear as current ones');
 assert.match(result.message,/40 min old/);
 assert.equal(handoff(p.report(old),{provider:'Claude'},old).handoff,false);
});
test('rewriting the report does not make a reading newer, and a limit last seen at 0 blocks in an old reading',t=>{
 const p=pacer(t);
 p.read(claude(start,{session:100}),start);
 const at=start+40*minute,report=p.read(null,at);
 assert.equal(report.updatedAt,at);
 const answer=ask(report,at);
 assert.deepEqual([answer.action,answer.reason,answer.old],['pause','five-hour-limit',true]);
 assert.equal(row(answer).weekLeft,null);
});
test('an old report gives its last known numbers, only for a provider the task may use',t=>{
 const p=pacer(t);
 const report=p.read(claude(start),start),at=start+hour,answer=ask(report,at);
 assert.deepEqual([answer.reason,answer.problem,answer.asOf,answer.providers],['no-report','report-old',null,[]]);
 assert.equal(answer.lastKnown.weekLeft,80);
 assert.equal(ask(report,at,{available:['Codex']}).lastKnown,null);
 assert.equal(plan(null,{},at).problem,'report-missing');
});
test('no advice tells an agent to open Pacer or to have the user update it',t=>{
 const p=pacer(t),texts=[plan(null,{},start).message];
 p.read(claude(start),start);
 for(const after of [5,20,200]){
  const at=start+after*minute,report=p.read(null,at);
  for(const mode of ['interactive','autonomous'])for(const provider of ['Claude','Codex'])texts.push(plan(report,{mode,provider},at).message,plan(report,{mode,provider},at+hour).message);
 }
 for(const text of texts)assert.doesNotMatch(text,/open pacer|check pacer|refresh|undefined|null/i);
});
// What the next check can do after the provider said that the sign-in expired, for each provider.
const signIns={
 Claude:{good:claude,expired:()=>expired,next:failures},
 Codex:{good:at=>raw('Codex',at,reset+week,20),
  expired:at=>({...raw('Codex',at-5*minute,reset+week,20),error:'Official quota read failed (code 401).',actionRequired:'sign-in'}),
  next:{'a collector that does not answer':()=>null,'another error':()=>({...raw('Codex',start,reset+week,20),error:'Official quota request timed out.'}),
   'the old reading again':()=>raw('Codex',start,reset+week,20)}}
};
for(const [provider,{good,expired,next}] of Object.entries(signIns))for(const [name,answer] of Object.entries(next))
test(provider+': an expired sign-in still wins after '+name+', also after a restart, until a newer reading',t=>{
 const p=pacer(t,provider),options={provider,mode:'autonomous'};
 const check=(report,at)=>{
  const result=plan(report,options,at);
  assert.deepEqual([result.reason,result.problem,handoff(report,options,at).handoff],['sign-in','sign-in',false]);
 };
 assert.equal(handoff(p.read(good(start),start),options,start).handoff,true);
 let at=start+5*minute;check(p.read(expired(at),at),at);
 at+=minute;check(p.read(answer(at),at),at);
 check(p.begin(at+1000),at+1000);
 p.restart();at+=minute;check(p.read(answer(at),at),at);
 at+=minute;
 assert.equal(handoff(p.read(good(at),at),options,at).handoff,true,'a newer reading ends it');
 at+=minute;assert.equal(handoff(p.read(null,at),options,at).handoff,true,'and it stays ended');
});
test('a limit from another account is not used for the account that is signed in now',t=>{
 const other={weekly:50,end:reset+week-36*hour},at=start+5*minute;
 for(const [left,options,reason] of [[{fable:null},{model:'fable'},'fable-unverified'],[{session:null},{},'five-hour-unverified']]){
  const p=pacer(t);
  p.read(claude(start),start);
  let report=p.read(claude(at,{...other,...left}),at);
  assert.equal(ask(report,at,options).reason,reason);assert.equal(handoff(report,{provider:'Claude',...options},at).handoff,false);
  p.restart();report=p.read(claude(at+minute,{...other,...left}),at+minute);
  assert.equal(ask(report,at+minute,options).reason,reason,'after a restart');
  // The same week, but the provider was signed out in between.
  const q=pacer(t);
  q.read(claude(start),start);q.read(expired,start+minute);q.read(null,start+2*minute);
  assert.equal(ask(q.read(claude(at,left),at),at,options).reason,reason,'after a sign-in failure');
  assert.equal(ask(q.read(claude(at+minute,left),at+minute),at+minute,options).reason,reason,'and later');
 }
});
test('a limit at 0 blocks after a sign-in failure or another weekly reset, and a reset shown a minute apart is the same week',t=>{
 const at=start+5*minute,p=pacer(t);
 p.read(claude(start,{session:100}),start);p.read(expired,start+minute);
 assert.equal(ask(p.read(claude(at,{session:null,end:reset+week-36*hour}),at),at).reason,'five-hour-limit');
 const q=pacer(t);
 q.read(claude(start),start);
 assert.equal(row(ask(q.read(claude(at,{fable:null,end:reset+week-minute}),at),at,{model:'fable'})).fable.left,60);
});
test('setting the clock back does not keep a provider signed out',t=>{
 const p=pacer(t);
 p.read(expired,start+2*hour);
 p.read(null,start);
 assert.notEqual(ask(p.read(claude(start+minute),start+minute),start+minute).reason,'sign-in');
});
test('a new schedule ends the remembered budget, not the reading',t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer schedule '));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const cli=require.resolve('../../build/app/agents/agent-cli.cjs');
 const schedule={timezone:'UTC',startHour:8,endHour:22,weekdayWeights:[1,1,1,1,1,1,1]};
 const before={providers:['Claude'],shortcuts:{peek:'',toggle:''},schedule,agents:{enabled:true,clients:[],allowed:['Claude']}};
 const at=start+minute,bridge=create({home,cli}),good=new Store();
 bridge.full(before,[good.update('Claude',claude(start),start).dashboard],start);
 const silent=()=>[new Store().update('Claude',null,at).dashboard],answer=()=>ask(bridge.full(before,silent(),at),at);
 const save=value=>bridge.apply(before,value,v=>v,{changedLinks:false});
 save({...before,agents:{...before.agents,maxWorkers:2}});
 assert.equal(answer().lastKnown,null);assert.notEqual(row(answer()).todayLeft,null,'another setting keeps the budget');
 save({...before,schedule:{...schedule,startHour:12}});
 assert.deepEqual([answer().reason,row(answer()).weekLeft,row(answer()).todayLeft],['budget-unknown',80,null]);
});
test('with an expired sign-in, another account or a new schedule, agents get the missing number and no options',t=>{
 const at=start+5*minute,options={provider:'Claude',workers:2};
 const check=(report,reason,more={})=>{
  const a=plan(report,{...options,...more},at);
  assert.deepEqual([a.action,a.reason,a.workers,a.options,a.suggestion.option],['verify',reason,0,[],null]);
  assert.equal(a.unusedAtReset,null);assert.equal(a.hardFacts[0].kind,'unverified');
  assert.doesNotMatch(a.message+a.suggestion.text,/do more|room for more/i);
  assert.equal(handoff(report,{...options,...more},at).handoff,false);
  return a;
 };
 // Far behind plan, so that a known reading would offer to do more.
 const behind={weekly:1,end:start+2*24*hour},p=pacer(t);
 assert.ok(plan(p.read(claude(start,behind),start),options,start).options.some(o=>o.id==='more'));
 p.read(expired,start+minute);
 check(p.read(null,at),'sign-in');
 const other=pacer(t),now={...behind,end:behind.end-12*hour};
 other.read(claude(start,behind),start);
 const switched=other.read(claude(at,{...now,session:null,fable:null}),at);
 assert.equal(check(switched,'five-hour-unverified').limits.find(l=>l.limit==='five-hour').status,'unverified');
 assert.equal(check(switched,'fable-unverified',{model:'fable'}).limits.find(l=>l.limit==='fable').status,'unverified');
 const same=pacer(t),report=same.read(claude(at,behind),at);
 Object.assign(report.accounts[0],{todayLeft:null,budget:null,dayEnds:null,delta:null});
 const today=check(report,'budget-unknown').limits.find(l=>l.limit==='today');
 assert.deepEqual([today.left,today.status],[null,'unverified']);
});
