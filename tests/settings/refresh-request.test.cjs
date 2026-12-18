'use strict';
// When a reading is too old or missing, the real pacer command asks the running app for a new one by itself.
const test=require('node:test'),assert=require('node:assert/strict');
const os=require('node:os'),fs=require('node:fs'),path=require('node:path');
const {spawn}=require('node:child_process');
const {ask,answered,listener}=require('../../build/app/agents/refresh-request.cjs');
const {publish}=require('../../build/app/agents/agent-export.cjs');
const cli=require.resolve('../../build/app/agents/agent-cli.cjs'),minute=60000;
const requestFile='pacer-refresh-request.local.json';
function home(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer request ')),tmp=path.join(dir,'tmp');
 fs.mkdirSync(tmp);t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 return {dir,tmp,file:path.join(dir,'agent-status.local.json')};
}
const report=(read,extra={})=>{const now=Date.now();return {version:1,updatedAt:now,preferences:{enabled:true},accounts:[{name:'Claude',state:'ready',
 observedAt:read,weekLeft:80,resetAt:now+90*60*minute,todayLeft:10,budget:15,dayEnds:now+600*minute,estimated:false,delta:0,session:null,fable:null,banked:null,...extra}]}};
function run(h,...args){
 return new Promise(resolve=>{
  const started=Date.now(),child=spawn(process.execPath,[cli,...args],{env:{...process.env,PACER_STATUS_FILE:h.file,TEMP:h.tmp,TMP:h.tmp,TMPDIR:h.tmp},stdio:['ignore','pipe','pipe']});
  let out='',err='';
  child.stdout.on('data',d=>out+=d);child.stderr.on('data',d=>err+=d);
  child.on('close',code=>resolve({code,err,out,took:Date.now()-started,get json(){return JSON.parse(out)}}));
 });
}
const plan=(h,...args)=>run(h,'plan','--provider','Claude','--mode','autonomous','--json',...args);
// Stands in for the running app.
function app(t,h,renew){
 const l=listener({dir:h.dir,tmp:h.tmp,enabled:()=>true,renew}),timer=setInterval(()=>l.tick(),50);
 t.after(()=>clearInterval(timer));
}
test('an old reading is renewed by the running app and the same command answers with it',async t=>{
 const h=home(t),asked=[];
 publish(h.file,report(Date.now()-20*minute));
 app(t,h,async name=>{asked.push(name);await new Promise(r=>setTimeout(r,400));publish(h.file,report(Date.now()))});
 const {code,json}=await plan(h);
 assert.deepEqual([code,json.action,json.old,json.problem,json.refresh.outcome],[0,'proceed',false,null,'updated']);
 assert.deepEqual(asked,['Claude']);
});
test('a missing report is also answered, and status and the hook never ask or wait',async t=>{
 const h=home(t);
 const hook=await run(h,'hook','--host','claude'),status=await run(h,'status','--json'),skipped=await plan(h,'--no-wait');
 assert.deepEqual([hook.code,hook.out,status.code,status.json.problem,skipped.code,skipped.json.problem],[0,'',3,'report-missing',3,'report-missing']);
 assert.deepEqual(fs.readdirSync(h.dir),['tmp']);assert.deepEqual(fs.readdirSync(h.tmp),[]);
 app(t,h,async()=>publish(h.file,report(Date.now())));
 const {json}=await run(h,'plan','--json');
 assert.deepEqual([json.action,json.provider],['proceed','Claude']);
});
test('with the app closed the command stops waiting soon and gives the old numbers, never capacity',async t=>{
 const h=home(t);
 publish(h.file,report(Date.now()-20*minute));
 const {code,json,took}=await plan(h);
 assert.deepEqual([code,json.action,json.handoff,json.workers,json.old,json.lastKnown.weekLeft,json.refresh.outcome],[0,'verify',false,0,true,80,'app-not-answering']);
 assert.ok(took<9000,took+' ms');
});
test('a failed read in the app gives the old numbers and the reason',async t=>{
 const h=home(t),attempt={at:Date.now(),state:'error',reason:'cached-screen'};
 publish(h.file,report(Date.now()-20*minute,{attempt}));
 app(t,h,async()=>{throw Error('failed')});
 const {json}=await plan(h);
 assert.deepEqual([json.action,json.problem,json.refresh.outcome],['verify','cached-screen','no-new-reading']);
});
test('an agent that cannot write or reach the folder still gets an answer',async t=>{
 const h=home(t);
 h.file=path.join(h.dir,'absent','agent-status.local.json');h.tmp=path.join(h.dir,'absent');
 const {json}=await plan(h);
 assert.deepEqual([json.action,json.problem,json.refresh.outcome],['verify','report-missing','not-allowed']);
});
test('requests are for now, go to the temporary folder when needed, and read each provider at most once a minute',async t=>{
 const h=home(t),read=[];
 let time=Date.now();
 const l=listener({dir:h.dir,tmp:h.tmp,enabled:()=>true,renew:async n=>{read.push(n)},now:()=>time});
 ask({dir:h.dir,tmp:h.tmp,providers:['Claude'],now:time-31000});
 await l.tick();assert.deepEqual(read,[],'a request from before the app started is ignored');
 assert.equal(fs.existsSync(path.join(h.dir,requestFile)),false);
 // Two agents at once: both providers are read.
 ask({dir:h.dir,tmp:h.tmp,providers:['Claude'],now:time-5});
 const at=ask({dir:h.dir,tmp:h.tmp,providers:['Codex','Other'],now:time});
 await l.tick();assert.deepEqual(read.sort(),['Claude','Codex']);assert.equal(answered(h.dir,at),'done');
 time+=30000;ask({dir:h.dir,tmp:h.tmp,providers:['Claude'],now:time});await l.tick();assert.equal(read.length,2);
 time+=31000;
 const other=ask({dir:path.join(h.dir,'denied'),tmp:h.tmp,providers:['Claude'],now:time});
 assert.equal(other,time);
 await l.tick();assert.equal(read.length,3);assert.equal(answered(h.dir,time),'done');
});
test('after the clock is set back, requests are read again and an answer from before does not count',async t=>{
 const h=home(t);
 let time=Date.now(),reads=0;
 const l=listener({dir:h.dir,tmp:h.tmp,enabled:()=>true,renew:async()=>{reads++},now:()=>time});
 const request=async()=>{const at=ask({dir:h.dir,tmp:h.tmp,providers:['Claude'],now:time});await l.tick();return at};
 await request();assert.equal(reads,1);
 time-=120*minute;
 assert.equal(answered(h.dir,time,time),null);
 const at=await request();
 assert.deepEqual([reads,answered(h.dir,at,time)],[2,'done']);
 time+=30000;await request();assert.equal(reads,2,'still at most once a minute');
});
test('the prompt hook answers well inside its 3-second limit, also when the reading is old',async t=>{
 const h=home(t);
 publish(h.file,report(Date.now()-20*minute));
 // A busy computer can slow down one start. A hook that waits is slow every time.
 let best=Infinity;
 for(let i=0;i<6&&best>=1800;i++){
  const hook=await run(h,'hook','--host','claude');
  assert.deepEqual([hook.code,hook.err],[0,'']);
  best=Math.min(best,hook.took);
 }
 assert.ok(best<1800,best+' ms');
 assert.deepEqual(fs.readdirSync(h.dir).sort(),['agent-status.local.json','tmp']);
});
test('reports replaced while agents read them are always readable',async t=>{
 const h=home(t);
 publish(h.file,report(Date.now()));
 let running=true,writes=0;
 const writer=(async()=>{while(running){try{publish(h.file,report(Date.now()));writes++}catch{}await new Promise(r=>setImmediate(r))}})();
 const answers=await Promise.all(Array.from({length:12},()=>plan(h,'--no-wait')));
 running=false;await writer;
 assert.ok(writes>12);
 assert.deepEqual([...new Set(answers.map(a=>a.json.action))],['proceed']);
});
