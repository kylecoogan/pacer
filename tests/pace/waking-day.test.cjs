'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),S=require('../../build/app/pace/weekly-series.js'),Chart=require('../../build/app/charts/weekly-chart.js'),Active=require('../../build/app/pace/active-time.js');
const T=s=>Date.parse(s),iso=t=>new Date(t).toISOString(),H=3600000,preferences={timezone:'America/Los_Angeles',startHour:8,endHour:24};
function provider(readings,name='Codex',prefs=preferences,start=T('2026-10-10T07:00:00Z')){
 const end=start+7*24*H,rows=readings.map(([at,used])=>({limitId:name==='Codex'?'codex':'claude',slot:name==='Codex'?'primary':'seven_day',startAt:iso(start),resetAt:iso(end),observedAt:iso(at),usedPercent:used,startInferred:true,source:name==='Codex'?'official app-server automatic':'Official Claude Code /usage UI'}));
 return {name,status:'connected',windows:[{...rows.at(-1),numeric:true,fixed:{preferences:prefs},weeklyCycle:S.cycle(name,rows.at(-1),prefs),weeklySamples:rows}]};
}
test('00:30 Oct14 belongs to the Oct13 8 AM–8 AM waking day for both providers',()=>{
 const now=T('2026-10-14T07:30:00Z');for(const name of ['Codex','Claude']){const v=S.view(provider([[T('2026-10-13T16:00:00Z'),30],[T('2026-10-14T06:55:00Z'),40],[now-60000,42]],name),now),day=S.today(v);assert.equal(day.day,'2026-10-13');assert.equal(day.start,T('2026-10-13T15:00:00Z'));assert.equal(day.end,T('2026-10-14T15:00:00Z'));assert.deepEqual(day.points,v.points);assert.equal(day.latest.used,42);assert.equal(day.expected,v.expected);}
});
test('Civil midnight retains earlier waking-day reports and current after-midnight reports',()=>{
 const midnight=T('2026-10-14T07:00:00Z'),p=provider([[midnight-2*H,30],[midnight-60000,31],[midnight+60000,32]]),before=S.today(S.view(p,midnight-1)),after=S.today(S.view(p,midnight+120000));assert.equal(before.start,after.start);assert.equal(before.end,after.end);assert.deepEqual(after.points.slice(0,2),before.points);assert.equal(after.latest.used,32);
});
test('The window rolls at exactly 8 AM and never carries yesterday usage into a new day',()=>{
 const wake=T('2026-10-14T15:00:00Z'),p=provider([[wake-60000,40]]),before=S.today(S.view(p,wake-1)),after=S.today(S.view(p,wake));assert.equal(before.day,'2026-10-13');assert.equal(after.day,'2026-10-14');assert.equal(before.end,after.start);assert.deepEqual(after.points,[]);assert.deepEqual(after.segments,[]);assert.equal(after.latest,null);assert.equal(S.view(p,wake).points.length,1);
});
test('A configured 10 AM start takes precedence over the 8 AM fallback',()=>{
 const now=T('2026-10-14T15:30:00Z'),prefs={...preferences,startHour:10},v=S.view(provider([[now-60000,40]],'Codex',prefs),now),day=S.today(v);assert.equal(day.start,T('2026-10-13T17:00:00Z'));assert.equal(day.end,T('2026-10-14T17:00:00Z'));assert.equal(day.startHour,10);assert.equal(S.dayWindow(day.end,prefs).start,day.end);
});
test('Configured start and timezone use the same allocation-day arithmetic as existing daily budgets',()=>{
 const now=T('2026-10-14T07:30:00Z'),prefs={timezone:'Etc/UTC',startHour:9,endHour:22},day=S.dayWindow(now,prefs),expected=Active.wakingPeriod(now,prefs);assert.equal(day.start,expected.start);assert.equal(day.end,expected.end);assert.equal(day.zone,'Etc/UTC');assert.equal(day.day,'2026-10-13');assert.equal(day.startHour,9);
});
test('Unknown or invalid starts fall back to 8 AM Pacific and never use an activity guess',()=>{
 const now=T('2026-10-14T07:30:00Z'),expected=S.dayWindow(now);for(const prefs of [undefined,null,{}, {startHour:-1}, {startHour:25}, {startHour:8.5}, {timezone:'Wrong/Zone',startHour:'9'}])assert.deepEqual(S.dayWindow(now,prefs),expected);assert.equal(expected.startHour,8);assert.equal(expected.zone,'America/Los_Angeles');
});
test('Configured start is preserved when history is unavailable',()=>{
 const now=T('2026-10-14T07:30:00Z'),p={name:'Claude',windows:[{slot:'seven_day',fixed:{preferences:{...preferences,startHour:10}}}]},day=S.today(S.view(p,now));assert.equal(day.available,false);assert.equal(day.startHour,10);assert.equal(day.start,T('2026-10-13T17:00:00Z'));assert.ok(Chart.section(day).includes('10 AM'));assert.equal(Chart.svg(day,800,180),'');
});
test('Spring waking day spans 23 hours while preserving genuine usage over the missing local hour',()=>{
 const now=T('2026-03-08T10:06:00Z'),v=S.view(provider([[T('2026-03-08T09:55:00Z'),30],[T('2026-03-08T10:05:00Z'),31]],'Codex',preferences,T('2026-03-05T16:00:00Z')),now),day=S.today(v);assert.equal(day.day,'2026-03-07');assert.equal(day.end-day.start,23*H);assert.deepEqual(day.points,v.points);assert.equal(day.segments[0].length,2);assert.equal(day.gaps,0);assert.ok(!Chart.ticks(day,800).some(t=>t.label==='2 AM'));
});
test('Fall waking day spans 25 hours and preserves reports across the repeated local hour',()=>{
 const now=T('2026-11-01T09:06:00Z'),v=S.view(provider([[T('2026-11-01T08:55:00Z'),30],[T('2026-11-01T09:05:00Z'),31]],'Claude',preferences,T('2026-10-29T15:00:00Z')),now),day=S.today(v);assert.equal(day.day,'2026-10-31');assert.equal(day.end-day.start,25*H);assert.deepEqual(day.points,v.points);assert.equal(day.segments[0].length,2);assert.equal(day.decreases,0);
});
test('A repeated-hour tick appears once, at a genuine local time, without ambiguous overlapping labels',()=>{
 const day={...S.dayWindow(T('2026-11-01T12:00:00Z'),{...preferences,startHour:7}),window:'today'},ticks=Chart.ticks(day,800),ones=ticks.filter(t=>t.label==='1 AM');assert.equal(ones.length,1);assert.equal(ones[0].at,T('2026-11-01T08:00:00Z'));assert.equal(ticks[0].at,day.start);assert.equal(ticks.at(-1).at,day.end);
});
test('Late-night graphs do not extend genuine usage to now, tomorrow morning or a future report',()=>{
 const now=T('2026-10-14T07:30:00Z'),p=provider([[now-20*60000,40],[now-10*60000,41],[T('2026-10-14T15:01:00Z'),50]]),day=S.today(S.view(p,now));assert.equal(day.points.length,2);assert.equal(day.latest.at,now-10*60000);assert.ok(day.segments.flat().every(p=>p.at<=now-10*60000));assert.ok(Chart.svg(day,800,180).includes('data-actual-segment'));assert.equal((Chart.svg(day,800,180).match(/data-actual-observation=/g)||[]).length,2);
});
test('Waking day names the Oct13 window and 8 AM–8 AM Pacific without implying sleep detection',()=>{
 const now=T('2026-10-14T07:30:00Z'),day=S.today(S.view(provider([[now-60000,40]]),now)),section=Chart.section(day);assert.ok(section.includes('<h4>Waking day</h4>'));assert.ok(section.includes('Oct 13'));assert.ok(section.includes('8 AM–8 AM Pacific'));assert.ok(!/detected|asleep|sleeping|calendar day/i.test(section));assert.ok(Chart.svg(day,800,180).includes('Waking day'));
});
test('The waking window retains the original weekly ideal, absolute usage and y maximum',()=>{
 const now=T('2026-10-14T07:30:00Z'),v=S.view(provider([[T('2026-10-13T14:50:00Z'),139],[T('2026-10-13T15:10:00Z'),3],[now-60000,5]]),now),day=S.today(v);assert.equal(day.maxUsed,139);assert.equal(day.latest.used,5);assert.equal(day.expected,v.expected);assert.equal(day.delta,v.delta);assert.ok(day.plan.points[0].used>0);for(const point of day.plan.points)assert.ok(Math.abs(point.used-S.idealAt(v.plan,point.at))<1e-8);for(const graph of [v,day])assert.ok(Chart.svg(graph,800,180,150).includes('data-chart-y-max="150"'));
});
