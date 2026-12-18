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
function pacer(t){
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer readings '));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const store=new Store(),settings={providers:['Claude'],agents:{enabled:true}};
 let bridge=create({home}),pair;
 return {
  store,home,
  restart(){bridge=create({home})},
  read(answer,at){store.begin('Claude',at);pair=store.update('Claude',answer,at);return this.report(at)},
  begin(at){pair=store.begin('Claude',at);return this.report(at)},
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
