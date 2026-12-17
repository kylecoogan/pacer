'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {plan,preferences}=require('../../build/app/agents/agent-advice.cjs');
const now=Date.parse('2027-05-03T16:00Z'),hour=3600000;
const account=(name,patch={})=>({
 name,state:'ready',observedAt:now-60000,weekLeft:63,resetAt:now+72*hour,
 todayLeft:10,budget:16,dayEnds:now+19*hour,delta:-2,
 session:{left:60,resetAt:now+hour,observedAt:now-60000},...patch
});
const report=(a={},b={},settings={})=>({version:1,updatedAt:now,accounts:[account('Codex',a),account('Claude',b)],preferences:preferences(settings,['Codex','Claude'])});
const ask=(r,options={})=>plan(r,{provider:'Codex',workers:4,...options},now);
test('a human in the loop chooses whether to slow down or use another eligible account',()=>{
 const result=ask(report({delta:6}));
 assert.equal(result.action,'ask');
 assert.equal(result.provider,'Codex');
 assert.equal(result.workers,0);
 assert.deepEqual(result.alternatives,['Claude']);
 assert.deepEqual(result.providers[0].reasons,['ahead-of-plan']);
 assert.equal(result.providers[0].weekLeft,63);
 assert.equal(result.providers[0].todayLeft,10);
});
test('an autonomous agent conserves usage when fast and pauses at an exhausted budget',()=>{
 const options={mode:'autonomous'};
 const slow=ask(report({delta:6}),options);
 assert.equal(slow.action,'slow');assert.equal(slow.workers,1);
 const wait=ask(report({todayLeft:0}),options);
 assert.equal(wait.action,'pause');assert.equal(wait.workers,0);
 assert.equal(Date.parse(wait.recheckAt),now+19*hour);
 assert.equal(ask(report({delta:6},{},{whenFast:'pause'}),options).action,'pause');
 assert.equal(ask(report({todayLeft:-2},{},{whenSpent:'solo'}),options).action,'solo');
 assert.equal(ask(report({delta:6},{},{whenFast:'continue',maxWorkers:3}),options).workers,3);
});
test('a user can opt into switching, cap concurrency and limit the eligible local providers',()=>{
 const data=report({delta:6},{},{allowSwitch:true,maxWorkers:2});
 const options={mode:'autonomous'};
 const result=ask(data,options);
 assert.equal(result.action,'switch');assert.equal(result.provider,'Claude');assert.equal(result.workers,2);
 assert.equal(ask(data,{...options,locked:true}).provider,'Codex');
 assert.deepEqual(ask(data,{...options,available:['Codex']}).alternatives,[]);
 assert.equal(ask(data,{...options,available:['Codex']}).action,'slow');
 assert.equal(ask(report({delta:6},{},{allowSwitch:true,allowed:['Codex']}),options).action,'slow');
 assert.equal(ask(data).action,'ask');
 assert.equal(ask(report({weekLeft:0},{},{allowSwitch:true}),options).provider,'Claude');
 assert.equal(ask(report({weekLeft:0},{weekLeft:0},{allowSwitch:true,whenSpent:'solo'}),options).action,'pause');
});
test('the preference preview and agent may choose different warning thresholds without inventing capacity',()=>{
 const opts={mode:'autonomous'};
 assert.equal(ask(report({delta:2},{},{warnAhead:1}),opts).action,'slow');
 assert.equal(ask(report({delta:2},{},{warnAhead:5}),opts).action,'proceed');
 assert.equal(ask(report({weekLeft:7},{},{reserve:8}),opts).action,'pause');
 assert.equal(ask(report({weekLeft:8},{},{reserve:8}),opts).action,'pause');
 assert.equal(ask(report({todayLeft:1,budget:15}),opts).action,'slow');
 assert.equal(ask(report({session:{left:4,resetAt:now+hour,observedAt:now}}),opts).action,'slow');
 assert.equal(ask(report(),{...opts,workers:1}).workers,1);
});
test('old, incomplete, or unavailable data never approves a batch, even at a reported reset time',()=>{
 for(const patch of [{state:'offline'},{observedAt:now-901000},{observedAt:now+1},{resetAt:now},{dayEnds:now},{session:{left:75,resetAt:now+hour,observedAt:now-901000}},{weekLeft:NaN},{todayLeft:null},{delta:null}]){
  const r=ask(report(patch),{mode:'autonomous'});
  assert.equal(r.action,'verify',JSON.stringify(patch));
  assert.equal(r.workers,0);assert.equal(r.providers[0].state,'unknown');
 }
 for(const input of [null,{}, {...report(),updatedAt:now-901000},{...report(),updatedAt:now+1},{...report(),version:2}])assert.equal(ask(input).action,'verify');
 assert.equal(ask(report({observedAt:now-900000})).action,'proceed');
});
test('Fable, five-hour and weekly limits have independent clocks and banked credits never add capacity',()=>{
 const fable={left:0,observedAt:now,resetAt:now+30*hour};
 const r=report({}, {fable,banked:{remaining:3,expiresAt:now+hour}});
 const opts={provider:'Claude',mode:'autonomous'};
 assert.equal(ask(r,opts).action,'proceed');
 const blocked=ask(r,{...opts,model:'fable'});
 assert.equal(blocked.action,'pause');assert.equal(Date.parse(blocked.recheckAt),fable.resetAt);
 assert.equal(ask(report(),{...opts,model:'fable'}).action,'verify');
 const zero={left:0,resetAt:now+hour,observedAt:now};
 const short=ask(report({session:zero}),{mode:'autonomous'});
 assert.equal(short.action,'pause');assert.equal(Date.parse(short.recheckAt),zero.resetAt);
 assert.equal(ask(report({session:{...zero,resetAt:now}})).action,'verify');
 assert.equal(ask(report({weekLeft:0,banked:{remaining:4}}),{mode:'autonomous'}).action,'pause');
});

test('corrupt policy input can neither expand provider eligibility nor grant extra workers',()=>{
 const options={mode:'autonomous'};
 const r=report({weekLeft:0},{},{allowed:['Codex'],allowSwitch:true,maxWorkers:1});
 r.preferences.allowed='Codex';
 assert.notEqual(ask(r,options).action,'switch');
 assert.deepEqual(preferences({allowed:'Codex'},['Codex','Claude']).allowed,[]);
 const cap=report();cap.preferences.maxWorkers='1';
 assert.ok(ask(cap,options).workers<=1);
});
test('an unknown reset does not mask sign-in',()=>{
 const acct=ask(report({state:'signin',resetAt:null,observedAt:null}));
 assert.equal(acct.reason,'sign-in');
});

test('a day with no scheduled time is not described as a spent budget or a provider limit',()=>{
 const none={todayLeft:0,budget:0,estimated:true,delta:4.5};
 const reading=ask(report(none));
 assert.equal(reading.action,'ask');
 assert.equal(reading.reason,'no-budget');
 assert.equal(reading.providers[0].state,'unscheduled');
 assert.doesNotMatch(reading.message,/spent|limit reached/);
 assert.equal(reading.providers[0].aheadBy,4.5);
 assert.equal(ask(report(none),{mode:'autonomous'}).action,'pause');
 assert.equal(ask(report(none,{},{whenSpent:'solo'}),{mode:'autonomous'}).action,'solo');
 assert.equal(ask(report({...none,weekLeft:0})).reason,'weekly-limit');
 const late=ask(report({...none,todayLeft:-1}));
 assert.equal(late.reason,'daily-budget');
 assert.match(late.message,/outside.*plan/i);
 assert.doesNotMatch(late.message,/spent|limit reached/);
 assert.equal(late.workers,0);
});
