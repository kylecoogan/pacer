'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const os=require('node:os'),fs=require('node:fs'),path=require('node:path');
const {create,kept}=require('../../build/app/providers/attempt-log.cjs');
test('the check history explains a missing reading, stays small and holds no provider text',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer log '));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'log.json'),read=()=>JSON.parse(fs.readFileSync(file,'utf8')).providers.Claude;
 let time=Date.parse('2026-10-05T18:00:00Z');
 const log=create({file,now:()=>time}),ok={state:'connected',reason:'',sourceObservedAt:'2026-10-05T17:59:00.000Z'};
 log.record('Claude',ok);time+=15000;log.record('Claude',ok);time+=15000;
 log.record('Claude',{state:'offline',code:'no-answer',reason:'PRIVATE person@example.com',account:'PRIVATE',sourceObservedAt:ok.sourceObservedAt});
 assert.deepEqual(read(),[
  {from:'2026-10-05T18:00:00.000Z',to:'2026-10-05T18:00:15.000Z',count:2,state:'connected',reason:null,readingAt:ok.sourceObservedAt},
  {from:'2026-10-05T18:00:30.000Z',to:'2026-10-05T18:00:30.000Z',count:1,state:'offline',reason:'no-answer',readingAt:ok.sourceObservedAt}]);
 assert.doesNotMatch(fs.readFileSync(file,'utf8'),/PRIVATE/);
 const next=create({file,now:()=>time});
 for(let i=0;i<200;i++)next.record('Claude',i%2?ok:{state:'error',code:'read-failed'});
 assert.equal(read().length,kept);
 assert.deepEqual(fs.readdirSync(dir),['log.json']);
 fs.writeFileSync(file,'{broken');create({file}).record('Claude',ok);assert.equal(read().length,1);
});
test('the check history is still saved after the clock is set back',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer log '));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'log.json'),ok={state:'connected',sourceObservedAt:'2026-10-05T15:59:00.000Z'};
 let time=Date.parse('2026-10-05T18:00:00Z');
 const log=create({file,now:()=>time});
 log.record('Claude',ok);time-=2*3600000;log.record('Claude',ok);
 assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).providers.Claude[0].count,2);
});
