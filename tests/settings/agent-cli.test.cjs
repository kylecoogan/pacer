'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {fixture}=require('../fixtures/weighted-fixtures.cjs');
const {report,publish}=require('../../build/app/agents/agent-export.cjs');
const {plan}=require('../../build/app/agents/agent-advice.cjs');
const now=Date.parse('2027-10-13T20:00:00Z');
function setup(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer Agent Test '));
 t.after(()=>fs.rmSync(root,{force:true,recursive:true}));
 const file=path.join(root,'agent-status.local.json');
 const cli=(...args)=>spawnSync(process.execPath,[require.resolve('../../build/app/agents/agent-cli.cjs'),...args],{cwd:root,
  encoding:'utf8',env:{...process.env,PACER_STATUS_FILE:file},input:'{"prompt":"private-input","transcript_path":"never-access"}',timeout:15000});
 return {root,file,cli};
}
const prefs={enabled:true,maxWorkers:3,warnAhead:1,allowSwitch:true};
test('status export uses real Orbit fields and drops all private material, credit titles and history',()=>{
 const c=fixture('Codex','weighted',now),b=fixture('Claude','weighted-negative',now);
 c.manualResets={status:'available',verified:true,remaining:3,observedAt:new Date(now-5000).toISOString(),source:'sentinel SOURCE',credits:[{title:'sentinel',expiresAt:(now+60000)/1000}]};
 c.raw='sentinel';b.reason='sentinel';b.windows[0].fixed.private='sentinel';
 const r=report([c,b],prefs,now);
 assert.doesNotMatch(JSON.stringify(r),/sentinel|reason|history|timezone|email|session_id|weeklySamples|snapshot|credits/i);
 const answer=plan(r,{provider:'Claude',mode:'autonomous'},now);
 assert.equal(answer.action,'switch');assert.equal(answer.provider,'Codex');
 assert.equal(answer.providers[1].state,'spent');
 assert.equal(answer.providers[0].banked,3);
 assert.equal(plan(r,{},now+60000).providers[0].banked,null);
 assert.equal(answer.providers[0].weekLeft,64);
 assert.equal(answer.providers[0].todayLeft,Number(c.windows[0].budget.today.toFixed(4)));
 assert.equal(answer.providers[1].session.left,70);
 assert.equal(answer.providers[1].fable.left,100);
});
function sample(at){
 const c=fixture('Codex','weighted',now),d=fixture('Claude','weighted-negative',now);
 const r=report([c,d],prefs,now);
 const move=value=>Array.isArray(value)?value.map(move):typeof value==='object'&&value!==null?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,move(v)])):Number.isFinite(value)&&value>10**12?value-now+at:value;
 return move(r);
}
test('real CLI checks from another directory, respects locked targets and prints valid decisions',t=>{
 const {cli,file}=setup(t);
 publish(file,sample(Date.now()));
 const read=cli('status','--json');
 assert.equal(read.status,0,read.stderr);
 assert.equal(JSON.parse(read.stdout).providers.length,2);
 const advise=cli('plan','--provider','claude','--mode','autonomous','--workers','6','--json');
 assert.equal(advise.status,0,advise.stderr);
 const data=JSON.parse(advise.stdout);
 assert.deepEqual([data.action,data.provider,data.workers],['switch','Codex',3]);
 assert.match(cli('plan','--provider','Claude','--locked','--mode','autonomous').stdout,/pause/i);
 assert.match(cli('status').stdout,/Codex.*64%/);
 assert.match(cli('plan','--provider','Gemini','--json').stdout,/not-tracked/);
 for(const args of [['--provider','cdoex'],['--workers','-1'],['--mode','auto-ish'],['--model','fable','--provider','codex'],['--available','codex,Unknown']])assert.equal(cli('plan',...args).status,2);
});
test('hook output supplies model context on a warning, never reads prompts, never blocks and honors disable',t=>{
 const {cli,file}=setup(t);
 const r=sample(Date.now());
 publish(file,r);
 const hook=host=>cli('hook','--host',host);
 let answer=hook('claude');
 assert.equal(answer.status,0);assert.equal(answer.stderr,'');
 assert.doesNotMatch(answer.stdout,/private-input|never-access|permissionDecision|session_id/);
 const output=JSON.parse(answer.stdout).hookSpecificOutput;
 assert.equal(output.hookEventName,'UserPromptSubmit');
 assert.match(output.additionalContext,/Claude/);assert.match(output.additionalContext,/ask/i);assert.match(output.additionalContext,/unattended/i);
 assert.equal(hook('codex').stdout,'');
 assert.equal(hook('antigravity').stdout,'');
 r.accounts[0].delta=7;publish(file,r);
 assert.match(hook('codex').stdout,/ahead of plan/);
 r.accounts[0].name='Gemini';publish(file,r);
 assert.equal(hook('antigravity').stdout,'');
 r.preferences.allowed.push('Gemini');publish(file,r);
 assert.match(JSON.parse(hook('antigravity').stdout).injectSteps[0].systemMessage.systemMessage,/Gemini/);
 r.preferences.alerts=false;publish(file,r);
 assert.equal(hook('claude').stdout,'');
 r.preferences.enabled=false;publish(file,r);
 assert.equal(cli('status').status,3);assert.equal(hook('claude').stdout,'');
});
test('a missing report, stale app, malformed reading or invalid profile cannot invent permission',t=>{
 const {file,cli}=setup(t);
 for(const data of [null,'{invalid',JSON.stringify(sample(Date.now()-1000000)),JSON.stringify({version:1,accounts:[{}],updatedAt:Date.now()})]){
  if(data)fs.writeFileSync(file,data);
  const result=cli('plan','--json');
  assert.equal(result.status,3);assert.equal(JSON.parse(result.stdout).action,'verify');
  const hook=cli('hook','--host','claude');assert.equal(hook.status,0);assert.equal(hook.stderr+hook.stdout,'');
 }
});

test('advisory hooks honor available providers, locked targets and a specific Fable workload',t=>{
 const {cli,file}=setup(t),r=sample(Date.now());
 const claude=r.accounts[1];
 Object.assign(claude,{todayLeft:3,delta:-1});
 claude.fable.left=0;
 r.accounts[0].delta=7;
 publish(file,r);
 const locked=cli('hook','--host','codex','--provider','Codex','--locked','--available','Codex');
 assert.doesNotMatch(locked.stdout,/Claude/);assert.match(locked.stdout,/ahead of plan/);
 assert.equal(cli('hook','--host','claude').stdout,'');
 assert.match(cli('hook','--host','claude','--model','fable').stdout,/Fable limit/);
});
