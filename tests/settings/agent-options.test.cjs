'use strict';
// `pacer plan` gives facts, a suggestion and, when a person can answer, options that fit the numbers (#16).
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const advice='../../build/app/agents/agent-advice.cjs';
const {plan,handoff,preferences}=require(advice);
const {answers}=require('../fixtures/handoff-cases.cjs');
const {linker}=require('../../build/app/agents/agent-links.cjs');
const cli=require.resolve('../../build/app/agents/agent-cli.cjs');
const hour=3600000,fixed=Date.parse('2027-05-03T16:00Z');
const limit=(now,left,hours)=>({left,observedAt:now-60000,resetAt:now+hours*hour});
function report(now,claude={},settings={},codex={}){
 const base={state:'ready',observedAt:now-60000,weekLeft:43,resetAt:now+72*hour,todayLeft:10,budget:16,dayEnds:now+8*hour,delta:0,
  session:limit(now,60,2),banked:null};
 return {version:1,updatedAt:now,accounts:[{name:'Codex',...base,...codex},{name:'Claude',...base,fable:limit(now,60,72),...claude}],
  preferences:preferences({enabled:true,maxWorkers:2,...settings},['Codex','Claude'])};
}
const ask=(claude,options={},settings,codex)=>plan(report(fixed,claude,settings,codex),{provider:'Claude',workers:1,...options},fixed);
const ids=answer=>answer.options.map(o=>o.id);
const pick=(answer,id)=>answer.options.find(o=>o.id===id);
const ahead={delta:10,weekLeft:33};
function complete(answer){
 assert.ok(answer.options.length>=3&&answer.options.length<=4,ids(answer).join());
 assert.equal(new Set(ids(answer)).size,answer.options.length);
 assert.equal(answer.options.filter(o=>o.suggested).length,1);
 assert.equal(answer.suggestion.option,answer.options.find(o=>o.suggested).id);
 assert.ok(answer.suggestion.reason);
 for(const o of answer.options){
  assert.ok(o.label.length<=60,o.label);assert.ok(o.means.length>20&&o.means.length<=260,o.means);
  assert.doesNotMatch(o.label+o.means,/undefined|null|NaN|banked|buy/i);
 }
}
test('Fable at 6% with the week on plan is a note: work goes on, with the amount, the reset and Opus as the fallback',()=>{
 for(const mode of ['interactive','autonomous'])for(const whenFast of ['slow','pause','continue']){
  const a=ask({fable:limit(fixed,6,20)},{model:'fable',mode},{whenFast});
  assert.ok(!['ask','pause'].includes(a.action),mode+' '+whenFast+' '+a.action);assert.ok(a.workers>=1);
  assert.match(a.message,/Fable.*6% left, resets .*\(in 20 h\).*Opus/);
 }
 const a=ask({fable:limit(fixed,6,20)},{model:'fable'});
 complete(a);
 assert.equal(pick(a,'more').model,'Opus','there is room in the week, on Opus');
 assert.ok(a.options.every(o=>!o.provider||o.provider==='Claude'));
});
test('a five-hour limit at 10% or less is also a note, with its reset time',()=>{
 for(const left of [10,4]){
  const a=ask({session:limit(fixed,left,3)});
  assert.notEqual(a.action,'ask');assert.equal(a.workers,1);complete(a);
  assert.match(a.message,new RegExp('five-hour limit '+left+'% left, resets .*\\(in 3 h\\)'));
  assert.equal(pick(a,'more').startAt,new Date(fixed+3*hour).toISOString(),'more work fits after the reset');
 }
 const both=ask({...ahead,session:limit(fixed,4,3)});
 assert.equal(both.action,'ask','being ahead of plan still asks');
});
test('a limit at 0% is a fixed fact with its reset time, and is never offered',()=>{
 const fable=ask({fable:limit(fixed,0,20)},{model:'fable'});
 assert.equal(fable.workers,0);complete(fable);
 assert.deepEqual(fable.hardFacts.map(f=>f.kind),['used-up']);
 assert.match(fable.hardFacts[0].text,/Fable.*used up.*\(in 20 h\)/);
 for(const o of fable.options)assert.ok(o.model!=='Fable'&&!/with Fable|on Fable/i.test(o.label),o.label);
 const week=ask({weekLeft:0,todayLeft:0});
 assert.match(week.hardFacts[0].text,/week.*used up/i);
 complete(week);
 assert.ok(week.options.every(o=>o.provider!=='Claude'));
 assert.equal(ask({weekLeft:0,todayLeft:0},{locked:true}).options.length,0,'with nothing to choose, waiting is stated and not asked');
 const opus=ask({fable:limit(fixed,0,20),session:limit(fixed,0,2)},{model:'fable'});
 assert.ok(opus.options.every(o=>o.model!=='Opus'),'Opus shares the used-up five-hour limit');
});
test('a missing or old reading is marked unverified and gives no options',()=>{
 for(const claude of [{observedAt:fixed-hour},{state:'offline'},{session:limit(fixed-hour,60,2)},{delta:null},{state:'signin'}]){
  const a=ask(claude);
  assert.equal(a.action,'verify');assert.deepEqual(a.options,[]);assert.equal(a.workers,0);
  assert.ok(a.hardFacts.some(f=>f.kind==='unverified'),JSON.stringify(claude));
 }
 assert.ok(plan(null,{provider:'Claude'},fixed).hardFacts.some(f=>f.kind==='unverified'));
 assert.equal(ask({fable:null},{model:'fable'}).limits.find(l=>l.limit==='fable').status,'unverified');
});
test('a worker count lowered by the user’s maximum says so in JSON and in words',()=>{
 const a=ask({},{workers:3});
 assert.equal(a.workers,2);assert.deepEqual(a.workerCap,{requested:3,maximum:2});
 assert.match(a.hardFacts.map(f=>f.text).join(),/2 agents, not 3: your maximum is 2/);
 assert.equal(ask({},{workers:2}).workerCap,null);
 assert.ok(ask(ahead,{workers:5}).options.every(o=>o.workers<=2));
});
test('ahead of plan with days to go offers doing more as well as ways to cut back',()=>{
 const a=ask(ahead);
 complete(a);assert.equal(a.action,'ask');
 assert.deepEqual(ids(a).slice(0,3),['more','keep','slow']);
 assert.equal(a.suggestion.option,'slow');
 assert.match(pick(a,'more').means,/later days/);
 assert.match(a.message,/Offer the user/);
 assert.match(a.note,/usual hours/);
});
test('more is suggested when the reset is close and the current pace would leave usage unused, as an estimate',()=>{
 const soon={weekLeft:40,resetAt:fixed+10*hour,delta:-2};
 const a=ask(soon);
 complete(a);assert.equal(a.action,'proceed','the choice does not hold up the work');
 assert.equal(a.suggestion.option,'more');
 // 60% used in 158 hours is 3.8% in 10 hours.
 assert.match(a.suggestion.reason,/about 36%.*unused.*estimate/i);
 assert.equal(ask({...soon,delta:6}).suggestion.option,'more','even when ahead of plan');
 assert.equal(ask({...soon,weekLeft:10,delta:4}).suggestion.option,'keep','the rest lasts until the reset');
});
test('behind plan, doing more is suggested from the plan itself',()=>{
 const a=ask({delta:-12,weekLeft:60});
 complete(a);assert.equal(a.action,'proceed');assert.equal(a.suggestion.option,'more');
 assert.match(a.suggestion.reason,/12 points behind plan/);
 assert.deepEqual(ask({delta:0}).options,[],'on plan there is nothing to ask');
});
test('an estimate needs a day of data, and counts from a refill',()=>{
 const early=ask({delta:6,weekLeft:90,resetAt:fixed+160*hour});
 complete(early);
 assert.doesNotMatch(JSON.stringify(early.options),/estimate/);
 const refill=at=>({weekLeft:40,resetAt:fixed+10*hour,delta:-2,refill:{at:fixed-at*hour,left:100}});
 assert.match(ask(refill(50)).suggestion.reason,/about 28%/,'60% used in 50 hours');
 assert.doesNotMatch(JSON.stringify(ask(refill(5)).options),/estimate/);
});
test('when nearly nothing is left or the reserve is reached, doing more is not offered',()=>{
 const low=ask({...ahead,weekLeft:4});
 complete(low);assert.ok(!ids(low).includes('more'));
 const reserved=ask({weekLeft:8},{},{reserve:10});
 assert.ok(!ids(reserved).some(id=>['more','keep','slow','lighter'].includes(id)));
 assert.ok(reserved.hardFacts.some(f=>f.kind==='user-setting'&&/reserve/.test(f.text)));
});
test('another provider is offered only when allowed and usable, and always needs the user’s yes',()=>{
 const a=ask({...ahead,todayLeft:0});
 complete(a);
 const other=pick(a,'other');
 assert.deepEqual([other.provider,other.needsApproval],['Codex',true]);assert.match(other.means,/your yes/);
 const never=[ask(ahead,{},{allowed:['Claude']}),ask(ahead,{available:['Claude']}),ask(ahead,{locked:true}),ask(ahead,{},{},{weekLeft:0}),ask(ahead,{model:'fable'}),
  ask(ahead,{},{},{observedAt:fixed-hour})];
 for(const b of never){complete(b);assert.doesNotMatch(JSON.stringify([b.options,b.message]),/Codex/)}
 assert.deepEqual(plan(report(fixed,ahead,{allowed:['Claude']}),{provider:'Codex'},fixed).options,[]);
});
test('a spent or unscheduled day offers working on, the key work, a switch and waiting',()=>{
 for(const day of [{todayLeft:0},{todayLeft:0,budget:0},{todayLeft:-3,budget:0}]){
  const a=ask(day);complete(a);assert.ok(ids(a).includes('more')&&ids(a).includes('wait'));
  assert.equal(pick(a,'wait').startAt,new Date(fixed+8*hour).toISOString());
 }
});
test('every interactive answer in a wide grid is complete, within the rules, or has no options',()=>{
 let offered=0;
 for(const weekLeft of [0,3,10,43,90])for(const delta of [-10,0,4,12])for(const todayLeft of [-1,0,1,10])for(const session of [0,5,60])for(const fable of [0,6,60])
 for(const hours of [3,30,150])for(const model of [undefined,'fable'])for(const reserve of [0,5]){
  const r=report(fixed,{weekLeft,delta,todayLeft,resetAt:fixed+hours*hour,session:limit(fixed,session,2),fable:limit(fixed,fable,hours)},{reserve});
  const a=plan(r,{provider:'Claude',workers:3,model},fixed);
  if(a.options.length){offered++;complete(a)}else assert.notEqual(a.state,'fast');
  if(weekLeft<=reserve||session===0)assert.ok(a.options.every(o=>!o.workers||o.startAt||o.provider!=='Claude'),JSON.stringify(a.options));
  if(model&&fable===0)assert.ok(a.options.every(o=>o.model!=='Fable'));
  assert.deepEqual(plan(r,{provider:'Claude',workers:3,model,mode:'autonomous'},fixed).options,[]);
 }
 assert.ok(offered>1000,String(offered));
});
test('a provider that is not allowed is refused, however low its limits are',()=>{
 const low=[{session:limit(fixed,6,2)},{fable:limit(fixed,6,72)},{session:limit(fixed,6,2),fable:limit(fixed,6,72)},{...ahead,session:limit(fixed,6,2)},{weekLeft:40,resetAt:fixed+10*hour,delta:-2}];
 for(const claude of low)for(const model of [undefined,'fable'])for(const mode of ['interactive','autonomous'])for(const whenFast of ['slow','pause','continue'])
 for(const [options,settings] of [[{},{allowed:['Codex']}],[{available:['Codex']},{}]]){
  const a=ask(claude,{workers:2,model,mode,...options},{whenFast,...settings});
  assert.deepEqual([a.action,a.reason,a.workers,a.options,a.suggestion.option,a.unusedAtReset],['verify','excluded',0,[],null,null]);
  assert.equal(a.message,'Use only providers allowed for this task and in Pacer.');
 }
});
test('more work is not planned for after a five-hour reset that comes too late for this week',()=>{
 for(const model of [undefined,'fable'])for(const delta of [-2,10])for(const [weekly,session] of [[2,3],[2,2],[1,.95],[4,3.5],[.5,.8],[4,4.9]]){
  const a=ask({weekLeft:40,delta,resetAt:fixed+weekly*hour,session:limit(fixed,6,session)},{model});
  complete(a);assert.ok(!ids(a).includes('more'),JSON.stringify(a.options));
  assert.ok(a.options.every(o=>!o.startAt||Date.parse(o.startAt)<fixed+weekly*hour),'waiting would lose what is left of the week');
  if(delta<0)assert.match(a.suggestion.reason,session<weekly?/little time is left.*after the five-hour reset/:/the week resets before/);
 }
 assert.equal(ask({weekLeft:40,delta:-2,resetAt:fixed+10*hour,session:limit(fixed,6,3)}).suggestion.option,'more','there is time after this one');
});
test('in the last day of the week no option speaks of later days',()=>{
 for(const claude of [{...ahead},{...ahead,todayLeft:0},{todayLeft:0},{todayLeft:1},{todayLeft:0,budget:0}])for(const hours of [3,13,23]){
  const a=ask({...claude,weekLeft:20,resetAt:fixed+hours*hour});
  if(!pick(a,'more'))continue;
  assert.doesNotMatch(pick(a,'more').means,/later days/);
  if(pick(a,'wait')&&hours<8)assert.match(pick(a,'wait').means,/new week/);
 }
 assert.match(pick(ask({...ahead,weekLeft:8,resetAt:fixed+13*hour}),'more').means,/week can run out before the reset/);
});
test('changing to Opus always needs the user’s yes',()=>{
 for(const session of [limit(fixed,60,2),limit(fixed,6,2)]){
  const a=ask({fable:limit(fixed,6,72),session},{model:'fable'});
  assert.deepEqual([pick(a,'more').model,pick(a,'more').needsApproval],['Opus',true]);
  for(const b of [a,ask({...ahead,fable:limit(fixed,6,72),session},{model:'fable'})])
   for(const o of b.options)if(o.model==='Opus'||/ on Opus/.test(o.means))assert.equal(o.needsApproval,true,o.id);
 }
});
test('agents are not told to keep going on a used-up limit or into the reserve',()=>{
 for(const [claude,options,settings] of [[{weekLeft:0}],[{session:limit(fixed,0,2)}],[{fable:limit(fixed,0,72)},{model:'fable'}],[{weekLeft:8},{},{reserve:10}]]){
  const a=ask(claude,options,settings);
  assert.ok(a.options.length);assert.doesNotMatch(a.message,/agreed work/);
 }
 assert.match(ask(ahead).message,/Keep agreed work going/);
});
test('the wording fits the numbers',()=>{
 const spent=ask({weekLeft:30,resetAt:fixed+50.4*hour,delta:10});
 assert.match(pick(spent,'keep').means,/just about lasts until the reset \(estimate\)/);
 assert.doesNotMatch(JSON.stringify(spent.options),/about 0%/);
 const behind=ask({weekLeft:95,resetAt:fixed+150*hour,delta:-20});
 assert.match(pick(behind,'keep').means,/stay behind plan/);
 const both=ask({fable:limit(fixed,6,72),session:limit(fixed,6,2)},{model:'fable'});
 assert.match(both.message,/\. Five-hour limit 6% left/);assert.doesNotMatch(both.message,/\. five-hour/);
});
test('unknown numbers never lead to doing more, whatever else is known',()=>{
 const unknown=[{state:'signin'},{todayLeft:null,budget:null,dayEnds:null,delta:null},{delta:null},{session:{...limit(fixed,60,2),left:null}},{weekLeft:null},{fable:{...limit(fixed,60,72),left:null}}];
 for(const patch of unknown)for(const base of [{},{delta:-12},{delta:10},{fable:limit(fixed,0,20)},{session:limit(fixed,0,2)},{session:limit(fixed,6,2)},{weekLeft:0},{weekLeft:3},{resetAt:fixed+10*hour,delta:-2}])for(const model of [undefined,'fable']){
  if(patch.fable&&!model)continue;
  const a=ask({...base,...patch},{model,workers:3},{reserve:5}),text=JSON.stringify([patch,base,model,a.options]);
  assert.ok(!ids(a).includes('more'),text);assert.notEqual(a.suggestion.option,'more');if(a.action==='verify')assert.equal(a.unusedAtReset,null);
  if(a.options.length)complete(a);
  if(a.action==='verify')assert.deepEqual([a.options,a.suggestion.option],[[],null]);
 }
});
test('Fable used up right after a schedule change: Opus can be offered, without claiming there is room in the plan',()=>{
 const a=ask({fable:limit(fixed,0,20),todayLeft:null,budget:null,dayEnds:null,delta:null},{model:'fable'});
 complete(a);assert.deepEqual(ids(a),['lighter','wait','prepare']);assert.doesNotMatch(a.suggestion.reason,/room/);
 const b=ask({fable:limit(fixed,0,20),session:{...limit(fixed,60,2),left:null}},{model:'fable'});
 assert.doesNotMatch(JSON.stringify(b),/Claude is used up/);
});
test('unattended answers have facts and a suggestion, and nobody to ask',()=>{
 const a=ask(ahead,{mode:'autonomous',workers:2});
 assert.deepEqual([a.action,a.workers,a.options,a.suggestion.option],['slow',1,[],null]);
 assert.match(a.suggestion.text,/one/i);assert.match(a.suggestion.reason,/10 points ahead of plan/);
 assert.equal(a.limits.find(l=>l.limit==='week').left,33);
 assert.doesNotMatch(a.message,/Offer the user/);
});
test('limits state what is left, when each resets and how the week compares with the plan',()=>{
 const a=ask(ahead,{model:'fable'});
 assert.deepEqual(a.limits.map(l=>l.limit),['week','today','five-hour','fable']);
 assert.deepEqual(a.limits[0],{limit:'week',left:33,resetAt:new Date(fixed+72*hour).toISOString(),secondsUntilReset:72*3600,status:'ok',aheadBy:10});
 assert.deepEqual(ask(ahead).limits.map(l=>l.limit),['week','today','five-hour']);
});
test('handoff answers are exactly what they were before options existed',()=>{
 assert.deepEqual(answers(handoff),require('../fixtures/handoff-answers.json'));
 const r=report(fixed,{fable:limit(fixed,6,72)},{handoff:'proceed',whenFast:'pause'});
 const member=handoff(r,{provider:'Claude',model:'fable'},fixed);
 assert.deepEqual([member.handoff,member.answer.action,member.answer.options],[false,'pause',[]]);
 assert.notEqual(plan(r,{model:'fable',mode:'autonomous'},fixed).action,'pause','your own unattended plan takes low as a note');
});

function command(t){
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer options '));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const file=path.join(home,'.pacer','agent-status.local.json');
 fs.mkdirSync(path.dirname(file));
 return {home,publish:(...args)=>fs.writeFileSync(file,JSON.stringify(report(Date.now(),...args))),
  run:(args,input='{}')=>{
   const r=spawnSync(process.execPath,[cli,...args],{cwd:home,encoding:'utf8',input,timeout:30000,windowsHide:true,env:{...process.env,HOME:home,USERPROFILE:home,PACER_STATUS_FILE:file}});
   assert.equal(r.status,0,r.stderr);return r.stdout;
  }};
}
const hookText=out=>out?JSON.parse(out).hookSpecificOutput.additionalContext:'';
test('text and JSON carry the same facts, options and suggestion',t=>{
 const c=command(t);c.publish(ahead);
 const json=JSON.parse(c.run(['plan','--provider','Claude','--workers','4','--json'])),text=c.run(['plan','--provider','Claude','--workers','4']);
 complete(json);
 for(const part of [...json.options.flatMap(o=>[o.label,o.means]),json.suggestion.reason,json.note,...json.hardFacts.map(f=>f.text)])assert.ok(text.includes(part),part+'\n'+text);
 assert.match(text,/33% week left.*in 3 days.*10 points above plan/);
 assert.equal((text.match(/\(suggested\)/g)||[]).length,1);
 assert.doesNotMatch(c.run(['plan','--provider','Claude','--mode','autonomous']),/Offer the user|\(suggested\)/);
});
test('the prompt hook carries the options and stays quiet in that session until something changes',t=>{
 const c=command(t),prompt=session_id=>JSON.stringify({session_id,prompt:'private words "session_id":"b"'});
 const hook=(id,host='claude')=>hookText(c.run(['hook','--host',host],prompt(id)));
 c.publish(ahead);
 const first=hook('a');
 for(const part of ['1. Do more now','Keep the pace','Suggested','starting point','usual hours','--mode autonomous'])assert.ok(first.includes(part),part+'\n'+first);
 assert.ok(first.length<1900,String(first.length));
 assert.equal(hook('a'),'','nothing changed');
 assert.ok(hook('b'),'another session has not seen it');
 c.publish({...ahead,delta:11,weekLeft:32});
 assert.equal(hook('a'),'','a point more is not a change');
 c.publish({...ahead,delta:16,weekLeft:27});
 assert.ok(hook('a'),'usage moved');
 c.publish({...ahead,delta:16,weekLeft:27,resetAt:Date.now()+100*hour});
 assert.ok(hook('a'),'the reset moved');
 c.publish({...ahead,delta:16,weekLeft:27,resetAt:Date.now()+100*hour,todayLeft:0});
 assert.ok(hook('a'),'today ran out');
 assert.equal(hook('a'),'');
 const saved=fs.readdirSync(path.join(c.home,'.pacer')).map(f=>fs.readFileSync(path.join(c.home,'.pacer',f),'utf8')).join();
 assert.doesNotMatch(saved,/private words/,'the prompt is never kept');
 c.publish({},{},{...ahead});
 assert.match(hook('a','codex'),/Codex.*\n[\s\S]*1\. Do more now/);
});
test('the hook speaks up when usage would be lost at a near reset, and not when the week is simply on or behind plan',t=>{
 const c=command(t);
 c.publish({weekLeft:40,resetAt:Date.now()+10*hour,delta:-2});
 assert.match(hookText(c.run(['hook','--host','claude'])),/Suggested: 1/);
 c.publish({delta:-12,weekLeft:60});assert.equal(c.run(['hook','--host','claude']),'');
 c.publish({});assert.equal(c.run(['hook','--host','claude']),'');
 c.publish({weekLeft:40,resetAt:Date.now()+10*hour,delta:-2});
 fs.writeFileSync(path.join(c.home,'.pacer','hook-seen.local.json'),'{broken');
 assert.ok(c.run(['hook','--host','claude'],'not json'),'damaged memory or input never hides the options');
});
test('the hook says nothing for a provider that is not allowed or with alerts off',t=>{
 const c=command(t),low={session:limit(Date.now(),6,2)};
 c.publish(low);assert.ok(c.run(['hook','--host','claude']));
 c.publish(low,{allowed:['Codex']});assert.equal(c.run(['hook','--host','claude']),'');
 for(const claude of [low,ahead,{weekLeft:40,resetAt:Date.now()+10*hour,delta:-2}]){
  c.publish(claude,{alerts:false});assert.equal(c.run(['hook','--host','claude']),'');
 }
 c.publish({weekLeft:0});
 assert.doesNotMatch(hookText(c.run(['hook','--host','claude'])),/agreed work/);
});
test('every linked agent is told to offer options, treat old choices as a start and count the user’s hours',t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer options '));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const links=linker({home,node:process.execPath,cli});
 links.configure(['codex','claude','antigravity','copilot'],true);
 for(const name of ['.codex/AGENTS.md','.claude/CLAUDE.md','.gemini/GEMINI.md','.copilot/copilot-instructions.md']){
  const text=fs.readFileSync(path.join(home,name),'utf8');
  for(const words of [/options/,/do(ing)? more/i,/starting point/,/usual hours/,/once per change/,/agreed work going/,/you decide|agent decides/i,/never authorizes/])assert.match(text,words,name);
  assert.doesNotMatch(text,/Follow the returned advice|slow down, defer, or switch/);
 }
 fs.writeFileSync(path.join(home,'.pacer','hook-seen.local.json'),'{}');
 links.disconnect();
 assert.equal(fs.existsSync(path.join(home,'.pacer','hook-seen.local.json')),false,'disconnecting removes what the hook kept');
});
