'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Setup=require('../../build/app/settings/setup.cjs'),Weekly=require('../../build/app/pace/weekly-series.js');
const t=s=>Date.parse(s);
function guide(schedule,startAt,resetAt){
 return Weekly.ideal({preferences:schedule,startAt,resetAt});
}
test('new users can see an even guide without answering any scheduling questions',()=>{
 const fresh=Setup.defaults();
 assert.equal(fresh.schedule.startHour,0);
 assert.equal(fresh.schedule.endHour,24);
 assert.deepEqual(fresh.schedule.weekdayWeights,Array(7).fill(1));
 const first=Setup.validate({...fresh,providers:['Codex']});
 assert.deepEqual(first.schedule,fresh.schedule);
 const saved={...first,schedule:{...first.schedule,startHour:8,endHour:24,weekdayWeights:[1,1,.5,1,1,1,0]}};
 assert.deepEqual(Setup.validate(saved),saved);
});
test('a smooth guide stays straight through DST and midweek reset times',()=>{
 const g=require('../../build/app/ui/pace-guide.cjs');
 for(const [start,end] of [['2026-03-05T13:11:00Z','2026-03-12T12:11:00Z'],['2026-10-30T01:12:17Z','2026-11-06T02:12:17Z']]){
  const s=g.preset('smooth','America/Los_Angeles');
  const curve=guide(s,start,end);
  assert.equal(g.mode(s),'smooth');
  assert.equal(curve.points.length,2);
  assert.equal(Weekly.idealAt(curve,(t(start)+t(end))/2),50);
  assert.equal(Weekly.idealAt(curve,t(end)),100);
 }
});
test('workdays follows the local weekend and switching guides preserves custom hours and weights',()=>{
 const g=require('../../build/app/ui/pace-guide.cjs');
 const original={timezone:'Asia/Kolkata',startHour:9,endHour:19,weekdayWeights:[0,2,1,.5,1,1,0]};
 const work=g.preset('workdays',original.timezone);
 assert.equal(g.mode(work),'workdays');
 assert.equal(g.mode(original),'custom');
 const curve=guide(work,'2026-06-10T11:15:00Z','2026-06-17T11:15:00Z');
 const sat=t('2026-06-12T18:30:00Z'),mon=t('2026-06-14T18:30:00Z');
 assert.equal(Weekly.idealAt(curve,sat),Weekly.idealAt(curve,mon));
 assert.ok(Weekly.idealAt(curve,mon+3600000)>Weekly.idealAt(curve,mon));
 assert.deepEqual(original.weekdayWeights,[0,2,1,.5,1,1,0]);
 assert.throws(()=>g.preset('typo',original.timezone));
});
