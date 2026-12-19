'use strict';
// Saved decisions next to the numbers in `pacer plan`: which ones cover a request, and what they can never change (#17).
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {preferences}=require('../../build/app/agents/agent-advice.cjs');
const cli=require.resolve('../../build/app/agents/agent-cli.cjs');
const hour=3600000,limit=(now,left,hours)=>({left,observedAt:now-60000,resetAt:now+hours*hour});
// 20 points ahead of plan, so there are options and "slow" is suggested.
function report(change={},prefs={}){
 const now=Date.now(),base={state:'ready',observedAt:now-60000,weekLeft:43,resetAt:now+72*hour,todayLeft:10,budget:16,dayEnds:now+8*hour,delta:20,session:limit(now,60,2),banked:null};
 return {version:1,updatedAt:now,accounts:['Codex','Claude'].map(name=>({name,...base,...(name==='Claude'?{fable:limit(now,60,70)}:{}),...change})),
  preferences:preferences({enabled:true,maxWorkers:3,...prefs},['Codex','Claude'])};
}
function setup(t,value=report()){
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer decided '));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const file=path.join(home,'.pacer','agent-status.local.json'),folder=name=>{const dir=path.join(home,name);fs.mkdirSync(path.join(dir,'.git'),{recursive:true});return dir};
 fs.mkdirSync(path.dirname(file));
 const write=v=>fs.writeFileSync(file,JSON.stringify(v));write(value);
 const run=(args,cwd=home)=>{
  const r=spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8',timeout:30000,windowsHide:true,env:{...process.env,HOME:home,USERPROFILE:home,PACER_STATUS_FILE:file}});
  assert.ok([0,3].includes(r.status),r.stderr);return r.stdout;
 };
 return {home,write,folder,run,save:(text,...args)=>JSON.parse(run(['decision','save',text,'--agent','claude',...args,'--json'])).decision,
  plan:(args,cwd)=>JSON.parse(run(['plan','--no-wait','--json',...args],cwd))};
}
const texts=answer=>answer.decisions.map(d=>d.text);
test('a decision saved by one agent shows for another provider in another project, in JSON and text',t=>{
 const c=setup(t);
 c.run(['decision','save','Never below 2 agents','--agent','claude','--ends','never'],c.folder('one'));
 const answer=c.plan(['--provider','Codex'],c.folder('two'));
 assert.deepEqual(texts(answer),['Never below 2 agents']);
 assert.deepEqual([answer.decisions[0].savedBy,answer.decisions[0].ends,answer.decisions[0].changed,answer.moreDecisions,answer.decisionProblem],['claude','never',[],0,null]);
 assert.match(c.run(['plan','--no-wait','--provider','Codex']),/Decided before by the user \(a starting point, not an order\):\n- “Never below 2 agents” · every provider · until the user changes it · saved .* by claude\n/);
});
test('a decision shows only for the provider, model and project it covers',t=>{
 const c=setup(t),one=c.folder('one'),two=c.folder('two');
 c.save('fable','--model','fable');c.save('claude','--provider','Claude');c.save('one','--project',path.join(one,'.'));
 assert.deepEqual(texts(c.plan(['--provider','Codex'],two)),[]);
 assert.deepEqual(texts(c.plan(['--provider','Claude'],two)),['claude']);
 assert.deepEqual(texts(c.plan(['--model','fable'],two)),['claude','fable']);
 fs.mkdirSync(path.join(one,'src'));
 assert.deepEqual(texts(c.plan(['--provider','Codex'],path.join(one,'src'))),['one']);
 assert.deepEqual(texts(c.plan(['--available','Codex'],two)),[]);
 assert.deepEqual(texts(c.plan([],two)),['claude']);
});
test('a matching decision becomes the suggested option and changes nothing else',t=>{
 const c=setup(t),before=c.plan(['--provider','Claude','--workers','2']);
 assert.equal(before.suggestion.option,'slow');
 c.save('Do more this week','--provider','Claude','--option','more');
 const after=c.plan(['--provider','Claude','--workers','2']);
 assert.equal(after.suggestion.option,'more');assert.match(after.suggestion.reason,/^the user decided on .*: “Do more this week”$/);
 assert.deepEqual(after.options.map(o=>[o.id,o.suggested]),before.options.map(o=>[o.id,o.id==='more']));
 const bare=({suggestion,options,message,decisions,asOf,lastKnown,providers,limits,...rest})=>({...rest,options:options.map(({suggested,...o})=>o)});
 assert.deepEqual(bare(after),bare(before));
 assert.match(after.message,/Suggested: Do more now\. Reason: the user decided/);
 assert.equal(c.plan(['--provider','Codex']).suggestion.option,'slow');
});
test('a decision cannot move work to another provider, lift a used-up limit or make an old reading current',t=>{
 const room=report({},{allowSwitch:true});room.accounts[0].delta=0;
 const c=setup(t,room);
 c.save('Use Codex','--provider','Claude','--option','other');
 const other=c.plan(['--provider','Claude']);
 assert.ok(other.options.some(o=>o.id==='other'),'the other provider is on offer');
 assert.notEqual(other.suggestion.option,'other');assert.equal(other.provider,'Claude');
 c.save('Do more','--option','more');
 const now=Date.now();
 c.write(report({weekLeft:0,todayLeft:0}));
 const empty=c.plan(['--provider','Claude']);
 assert.deepEqual([empty.workers,empty.handoff,empty.options.some(o=>o.id==='more')],[0,false,false]);assert.deepEqual(texts(empty)[0],'Do more');
 c.write(report({observedAt:now-5*hour}));
 const old=c.plan(['--provider','Claude']);
 assert.deepEqual([old.action,old.old,old.workers,old.options],['verify',true,0,[]]);assert.equal(texts(old)[0],'Do more');
});
test('the newer of two conflicting decisions counts, and the general one returns when it ends',t=>{
 const c=setup(t),general=c.save('Always go slow','--ends','never','--option','slow'),newer=c.save('Do more on Claude','--provider','Claude','--option','more');
 const claude=c.plan(['--provider','Claude']);
 assert.deepEqual([texts(claude),claude.moreDecisions,claude.suggestion.option],[['Do more on Claude'],1,'more']);
 const codex=c.plan(['--provider','Codex']);
 assert.deepEqual([texts(codex),codex.suggestion.option],[['Always go slow'],'slow'],'the narrow decision does not touch other providers');
 const file=path.join(c.home,'.pacer','decisions',newer.id+'.json'),value=JSON.parse(fs.readFileSync(file,'utf8'));
 fs.writeFileSync(file,JSON.stringify({...value,endsAt:Date.now()-1}));
 assert.deepEqual(c.plan(['--provider','Claude']).decisions.map(d=>d.id),[general.id]);
});
test('the answer says what has changed since the decision',t=>{
 const c=setup(t,report({delta:-3}));
 c.save('Keep going','--provider','Claude');c.save('Usually keep going','--ends','never');
 assert.deepEqual(c.plan(['--provider','Claude']).decisions.map(d=>d.changed),[[],[]]);
 c.write(report({delta:15,todayLeft:0,resetAt:Date.now()+80*hour}));
 const [general,week]=c.plan(['--provider','Claude']).decisions;
 assert.equal(general.changed.length,2);assert.match(general.changed.join(),/now today’s budget used up.*3 points behind plan, now 15 points ahead of plan/);
 assert.equal(week,undefined,'its limit was reset early');
});
test('the list stays short, and a damaged file is named beside the same numbers',t=>{
 const c=setup(t),before=c.plan(['--provider','Claude']);
 for(let i=0;i<5;i++)c.save('decision '+i);
 fs.writeFileSync(path.join(c.home,'.pacer','decisions','00000001.json'),'{');
 const after=c.plan(['--provider','Claude']);
 assert.deepEqual([after.decisions.length,after.moreDecisions,after.workers,after.action],[3,2,before.workers,before.action]);
 assert.match(after.decisionProblem,/1 saved decision file is damaged.*00000001\.json/);
 assert.match(c.run(['plan','--no-wait','--provider','Claude']),/2 more: pacer decision list\.\n1 saved decision file is damaged/);
});
test('the prompt hook suggests the same option as pacer plan',t=>{
 const c=setup(t,{...report(),preferences:preferences({enabled:true,maxWorkers:3,alerts:true},['Codex','Claude'])});
 c.save('Keep the pace','--provider','Claude','--option','keep');
 assert.match(c.run(['hook','--host','claude']),/the user decided on .*Keep the pace/);
});
test('a decision for one provider never sets aside a general one when the answer is for another',t=>{
 const mixed=report();Object.assign(mixed.accounts[1],{weekLeft:20,delta:40});
 const c=setup(t,mixed);
 c.save('Always take it slow','--ends','never','--option','slow');c.save('More on Claude','--provider','Claude','--option','more');
 for(const args of [[],['--available','Codex,Claude']]){
  const answer=c.plan(args);
  assert.equal(answer.provider,'Codex');
  assert.deepEqual([texts(answer),answer.moreDecisions,answer.suggestion.option],[['More on Claude','Always take it slow'],0,'slow']);
 }
 assert.deepEqual(texts(c.plan(['--provider','Claude'])),['More on Claude']);
});
test('a decision for one limit sets aside only decisions for that limit, and different limits stand side by side',t=>{
 const c=setup(t);
 c.save('week','--provider','Claude','--limit','week','--option','more');c.save('five','--provider','Claude','--limit','five-hour','--option','wait');
 assert.deepEqual(texts(c.plan(['--provider','Claude'])),['five','week']);
 c.save('five again','--provider','Claude','--limit','five-hour','--option','keep');
 assert.deepEqual(texts(c.plan(['--provider','Claude'])),['five again','week']);
 c.save('all of Claude','--provider','Claude','--option','slow');
 assert.deepEqual(texts(c.plan(['--provider','Claude'])),['all of Claude']);
 c.save('today','--provider','Claude','--limit','today','--option','more');
 c.save('fable','--model','fable','--option','keep');
 assert.deepEqual(texts(c.plan(['--model','fable'])),['fable','today'],'Fable has its own limit');
 assert.deepEqual(texts(c.plan(['--provider','Claude'])),['today','all of Claude'],'a narrow limit leaves the rest of the general decision');
});
test('the decisions for the answer are shown before newer ones for other providers',t=>{
 const mixed=report();Object.assign(mixed.accounts[1],{weekLeft:20,delta:40});
 const c=setup(t,mixed);
 c.save('for Codex','--provider','Codex');for(let i=0;i<4;i++)c.save('Claude '+i,'--provider','Claude');
 const answer=c.plan([]);
 assert.equal(answer.provider,'Codex');assert.ok(texts(answer).includes('for Codex'));assert.deepEqual([answer.decisions.length,answer.moreDecisions],[3,2]);
});
test('when usage cannot be compared, changed says so and is never empty',t=>{
 const c=setup(t),file=path.join(c.home,'.pacer','agent-status.local.json'),unknown=/cannot compare usage/;
 const check=(args,text)=>{const d=c.plan(args).decisions.find(d=>d.text===text);assert.equal(d.changed.length,1,text);assert.match(d.changed[0],unknown)};
 fs.unlinkSync(file);c.save('no reading then','--provider','Claude','--option','more','--ends','never');
 check(['--provider','Claude'],'no reading then');
 c.write(report());check(['--provider','Claude'],'no reading then');
 c.save('good then','--provider','Claude','--ends','never');c.save('five','--provider','Claude','--limit','five-hour');
 assert.deepEqual(c.plan(['--provider','Claude']).decisions.map(d=>d.changed.length),[0,0,1]);
 c.write(report({session:undefined}));check(['--provider','Claude'],'five');
 c.write(report({observedAt:Date.now()-5*hour}));check(['--provider','Claude'],'good then');
 c.write({...report(),accounts:report().accounts.slice(0,1)});check(['--provider','Claude'],'good then');
 c.write(report({budget:null}));c.save('half known','--provider','Claude');check(['--provider','Claude'],'half known');check(['--provider','Claude'],'good then');
 c.write(report({state:'signin'}));check(['--provider','Claude'],'good then');
 fs.unlinkSync(file);check(['--provider','Claude'],'good then');check([],'good then');
});
test('a large drop in the limit a decision covers is a change, and one unknown at save cannot be compared',t=>{
 const c=setup(t),now=Date.now(),ask=args=>c.plan(['--provider','Claude',...args]).decisions[0].changed;
 const cases=[[['--model','fable'],['--model','fable'],'fable',left=>({fable:limit(now,left,70)}),60,51,50,/Fable limit/],
  [['--provider','Claude','--limit','five-hour'],[],'session',left=>({session:limit(now,left,2)}),60,51,50,/five-hour limit/],
  [['--provider','Claude','--limit','today'],[],'todayLeft',left=>({todayLeft:left,weekLeft:43}),10,6,5,/budget for today/]];
 for(const [scope,args,field,usage,then,small,large,words] of cases){
  c.write(report(usage(then)));const d=c.save(field,...scope);
  assert.deepEqual(ask(args),[],field);
  c.write(report(usage(small)));assert.deepEqual(ask(args),[],field+' a little lower');
  c.write(report(usage(large)));assert.equal(ask(args).length,1,field);assert.match(ask(args)[0],words);
  c.write(report({[field]:undefined}));c.run(['decision','remove',d.id]);const blind=c.save('blind',...scope,'--ends','never');
  c.write(report(usage(then)));assert.match(ask(args).join(),/cannot compare usage/,field+' unknown at save');
  c.run(['decision','remove',blind.id]);
 }
});
test('a decision with an end date tells when the weekly reset has moved',t=>{
 const c=setup(t),end=new Date(Date.now()+6*24*hour);
 c.save('Trip','--provider','Claude','--ends',end.getFullYear()+'-'+String(end.getMonth()+1).padStart(2,'0')+'-'+String(end.getDate()).padStart(2,'0'));
 assert.deepEqual(c.plan(['--provider','Claude']).decisions[0].changed,[]);
 c.write(report({resetAt:Date.now()+100*hour}));
 assert.deepEqual(c.plan(['--provider','Claude']).decisions[0].changed,['the weekly reset has moved']);
});
test('a decision for a project holds in its subfolders and worktrees, whatever the case of the path on Windows',t=>{
 const c=setup(t),main=c.folder('Main'),tree=path.join(c.home,'tree'),admin=path.join(main,'.git','worktrees','tree');
 fs.mkdirSync(admin,{recursive:true});fs.mkdirSync(tree);fs.writeFileSync(path.join(tree,'.git'),'gitdir: '+admin.replaceAll('\\','/')+'\n');
 const saved=c.save('here','--project',tree);
 assert.deepEqual(texts(c.plan([],main)),['here']);assert.deepEqual(texts(c.plan([],tree)),['here']);
 assert.deepEqual(texts(c.plan([],c.folder('Main two'))),[]);
 if(process.platform==='win32'){
  const file=path.join(c.home,'.pacer','decisions',saved.id+'.json'),value=JSON.parse(fs.readFileSync(file,'utf8'));
  fs.writeFileSync(file,JSON.stringify({...value,project:value.project.toUpperCase()}));
  assert.deepEqual(texts(c.plan([],main)),['here']);
 }
});
