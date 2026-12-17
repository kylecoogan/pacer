'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const M=require('../../build/app/usage/models.cjs'),D=require('../../build/app/usage/display-state.js'),F=require('../../build/app/usage/format.cjs');
// Unmodified source copies of the existing collector algorithms; no live writes.
const B=require('../../build/app/pace/budget-display.js'),P=require('../../build/app/pace/pacing.js');
const prefs={timezone:'America/Los_Angeles',startHour:8,endHour:24};
const row=(at,used=48,extra={})=>({limitId:'codex',slot:'primary',usedPercent:used,startAt:'2026-10-03T15:00:00Z',resetAt:'2026-10-10T15:00:00Z',observedAt:at,...extra});
const morning=row('2026-10-06T15:00:00Z');
function source(history,saved=B.recordAllocations(history,prefs),now=Date.parse(history.at(-1).observedAt)){
 const p=P.analyze(history,now,prefs);p.budget=B.display(p,{history,allocations:saved});
 return {raw:{pace:[p]},budget:p.budget,now};
}
function model(history,saved,now){const s=source(history,saved,now);return M.normalize('Codex',s.raw,s.now);}
function both(history,saved,now){const s=source(history,saved,now),p=s.raw.pace[0];return [M.normalize('Codex',s.raw,s.now),M.normalize('Claude',{access:{numeric:true},source:{lastReceivedAt:p.latest.observedAt},windows:[{slot:'seven_day',numeric:true,remaining:p.remaining,resetAt:p.latest.resetAt,budget:p.budget},{slot:'five_hour',numeric:true,remaining:80,resetAt:'2026-10-07T03:00:00Z'}]},s.now)];}
test('both AI displays use the observed daily delta and fixed allocation, separate from weekly use',()=>{
 for(const m of both([morning,row('2026-10-06T18:00:00Z',52)])){
  assert.equal(m.usedToday,4);assert.equal(m.weeklyRemaining,48);assert.equal(F.used(m.usedToday),'\u22124.00');assert.equal(m.daily,m.allocation-4);assert.equal(m.usedPercent,undefined);
 }
});
test('elapsed time and restarting never refresh the allowance or erase use',()=>{
 const saved=B.recordAllocations([morning],prefs),history=[morning,row('2026-10-06T18:00:00Z',52)],a=model(history,saved),b=model([row('2026-10-06T23:00:00Z',52)],JSON.parse(JSON.stringify(saved)));
 assert.equal(a.usedToday,b.usedToday);assert.equal(a.allocation,b.allocation);
});
test('over-budget and over-limit consumption stays an unclamped negative quota amount',()=>{
 for(const m of both([morning,row('2026-10-06T23:00:00Z',115)])){assert.equal(m.usedToday,67);assert.equal(F.used(m.usedToday),'\u221267.00');assert.ok(m.daily<0);assert.equal(m.weeklyRemaining,0);}
});
test('zero usage is 0 even with a zero daily allocation',()=>{
 const a=model([morning]);assert.equal(a.usedToday,0);assert.equal(F.used(a.usedToday),'0');
 const zero=row('2026-10-06T15:00:00Z',100),saved=B.recordAllocations([zero],prefs);for(const used of [100,105]){const m=model([zero,row('2026-10-06T18:00:00Z',used)],saved);assert.equal(m.allocation,0);assert.equal(m.usedToday,used-100);assert.equal(m.daily,100-used);}
});
test('missing or inconsistent daily fields do not invent zero daily use',()=>{
 for(const field of ['usedToday','allocation']){const s=source([morning,row('2026-10-06T18:00:00Z',52)]);delete s.budget[field];const m=M.normalize('Codex',s.raw,s.now);assert.equal(m.usedToday,null);assert.ok(m.daily>0);}
 const s=source([morning,row('2026-10-06T18:00:00Z',52)]);s.budget.usedToday=1;assert.equal(M.normalize('Codex',s.raw,s.now).usedToday,null);
});
test('stale, failed, paused, cached and missing baseline sources clear daily use',()=>{
 const s=source([morning,row('2026-10-06T18:00:00Z',52)]);
 for(const raw of [null,{...s.raw,paused:true},{...s.raw,error:'failed'}])assert.equal(M.normalize('Codex',raw,s.now).usedToday,null);
 for(const m of both([morning,row('2026-10-06T18:00:00Z',52)],undefined,s.now+16*60000)){assert.equal(m.usedToday,null);}
 const cached=M.normalize('Claude',{access:{numeric:false,status:'cached',reason:'Official UI cached'}},s.now);assert.equal(cached.usedToday,null);
 s.budget.status='unknown';s.budget.reason='Missing baseline';assert.equal(M.normalize('Codex',s.raw,s.now).usedToday,null);
});
test('the new morning clears yesterday immediately and waits for an observed new baseline',()=>{
 const history=[morning,row('2026-10-07T14:59:00Z',53)],saved=B.recordAllocations(history,prefs),before=model(history,saved);
 assert.equal(before.usedToday,5);const end=Date.parse('2026-10-07T15:00:00Z');
 const ticking=D.current(before,end);assert.equal(ticking.usedToday,null);assert.equal(ticking.daily,null);assert.equal(ticking.weeklyRemaining,47);
 const missing=model(history,saved,end);assert.equal(missing.usedToday,null);assert.match(missing.reason,/Awaiting|baseline|ended/);
 const after=model([...history,row('2026-10-07T15:00:00Z',53)]);assert.equal(after.usedToday,0);assert.equal(F.used(after.usedToday),'0');assert.equal(after.daily,after.allocation);
});
test('an actual weekly reset starts an independent daily baseline, and an old epoch stays ended',()=>{
 const history=[row('2026-10-10T14:59:00Z',95)],old=model(history),reset=Date.parse('2026-10-10T15:00:00Z');
 assert.equal(D.current(old,reset).usedToday,null);
 const fresh=row('2026-10-10T15:00:00Z',0,{startAt:'2026-10-10T15:00:00Z',resetAt:'2026-10-17T15:00:00Z'}),next=model([...history,fresh]);assert.equal(next.usedToday,0);assert.equal(next.weeklyRemaining,100);assert.equal(F.used(next.usedToday),'0');
});
test('decreases without a quota reset cannot credit or renew the used amount',()=>{const m=model([morning,row('2026-10-06T18:00:00Z',52),row('2026-10-06T19:00:00Z',51)]);assert.equal(m.usedToday,null);assert.equal(m.daily,null);});
test('renderer freshness expiry clears used amount between polls',()=>{const m=model([morning]);const stale=D.current(m,Date.parse(m.observedAt)+16*60000);assert.equal(stale.usedToday,null);assert.equal(stale.allocation,null);assert.equal(m.usedToday,0);});

test('used amount formatting has a minus sign, explicit zero and no percent sign',()=>{for(const [v,expected] of [[3.2,'\u22123.20'],[4,'\u22124.00'],[0,'0'],[-0,'0'],[null,'-'],[NaN,'-'],[-1,'-']]){assert.equal(F.used(v),expected);assert.ok(!F.used(v).includes('%'));}for(const m of both([morning,row('2026-10-06T18:00:00Z',52)])){assert.match(m.tooltip,/Used today: \u22124\.00 pp consumed/);assert.ok(!m.tooltip.split('\n').find(l=>l.startsWith('Used today:')).includes('%'));}});
