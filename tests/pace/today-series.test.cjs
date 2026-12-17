'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),S=require('../../build/app/pace/weekly-series.js'),Chart=require('../../build/app/charts/weekly-chart.js');
const H=3600000,iso=t=>new Date(t).toISOString(),T=s=>Date.parse(s),prefs={timezone:'America/Los_Angeles',startHour:8,endHour:24};
function provider(times,name='Codex',cycle={start:T('2026-10-10T07:00:00Z'),end:T('2026-10-17T07:00:00Z')},schedule=prefs){
 const samples=times.map(([at,used])=>({limitId:name==='Codex'?'codex':'claude',slot:name==='Codex'?'primary':'seven_day',startAt:iso(cycle.start),resetAt:iso(cycle.end),observedAt:iso(at),usedPercent:used,startInferred:true,source:name==='Codex'?'official app-server automatic':'Official Claude Code /usage UI'})),latest=samples.at(-1);
 return {name,status:'connected',windows:[{...latest,numeric:true,weeklyCycle:S.cycle(name,latest,schedule),weeklySamples:samples}]};
}
test('Pacific waking day survives midnight and rolls exactly at the configured 8 AM start',()=>{
 const before=S.dayWindow(T('2026-10-14T06:59:59.999Z')),after=S.dayWindow(T('2026-10-14T07:00:00Z')),wake=S.dayWindow(T('2026-10-14T15:00:00Z'));
 assert.deepEqual(before,{start:T('2026-10-13T15:00:00Z'),end:T('2026-10-14T15:00:00Z'),day:'2026-10-13',zone:'America/Los_Angeles',startHour:8});
 assert.deepEqual(after,before);assert.equal(wake.start,before.end);assert.equal(wake.end-wake.start,24*H);assert.equal(S.dayWindow(T('2026-10-14T00:00:00Z')).start,before.start);
});
test('Pacific spring and fall days contain exactly 23 and 25 hours',()=>{
 for(const [at,start,end,hours]of [['2026-03-08T10:00:00Z','2026-03-07T16:00:00Z','2026-03-08T15:00:00Z',23],['2026-11-01T10:00:00Z','2026-10-31T15:00:00Z','2026-11-01T16:00:00Z',25]]){const v=S.dayWindow(T(at));assert.equal(v.start,T(start));assert.equal(v.end,T(end));assert.equal(v.end-v.start,hours*H);}
});
test('Today preserves weekly absolute usage, weekly ideal and y maximum for both providers',()=>{
 const now=T('2026-10-14T19:00:00Z'),mid=S.dayWindow(now).start;
 for(const name of ['Codex','Claude']){const v=S.view(provider([[mid-600000,109],[mid+600000,111],[now-60000,115]],name),now),d=S.today(v);
 assert.deepEqual(d.points.map(p=>p.used),[111,115]);assert.equal(d.maxUsed,v.maxUsed);assert.equal(d.expected,v.expected);assert.equal(d.delta,v.delta);assert.equal(d.cycle,v.cycle);
 for(const point of d.plan.points)assert.ok(Math.abs(point.used-S.idealAt(v.plan,point.at))<1e-8);
 for(const chart of [v,d])assert.ok(Chart.svg(chart,800,180,125).includes('data-chart-y-max="125"'));assert.ok(d.plan.points[0].used>0);}
});
test('Valid connection across the waking boundary is clipped without an extra observation dot',()=>{
 const mid=T('2026-10-14T15:00:00Z'),v=S.view(provider([[mid-600000,40],[mid+600000,44]]),mid+1200000),d=S.today(v),svg=Chart.svg(d,800,180);
 assert.deepEqual(d.segments[0],[{at:mid,used:42,edge:true},{at:mid+600000,used:44}]);assert.equal(d.points.length,1);assert.equal(d.firstPlottedAt,mid);assert.equal(d.missingStart,false);assert.equal((svg.match(/data-actual-observation=/g)||[]).length,1);assert.ok(svg.includes('data-actual-segment'));
});
test('Line clipping handles both edges, exact endpoints and absent intersections',()=>{
 const line=[{at:0,used:20},{at:10,used:40},{at:20,used:30}];assert.deepEqual(S.clipLine(line,5,15),[{at:5,used:30,edge:true},line[1],{at:15,used:35,edge:true}]);assert.deepEqual(S.clipLine(line,0,20),line);assert.deepEqual(S.clipLine(line,21,30),[]);assert.deepEqual(S.clipLine([line[1]],11,20),[]);
});
test('Gaps, decreases and conflicts crossing the waking boundary remain broken',()=>{
 const mid=T('2026-10-14T15:00:00Z');
 for(const readings of [[[mid-40*60000,30],[mid+60000,40]],[[mid-60000,50],[mid+60000,1]],[[mid-60000,30],[mid-60000,31],[mid+60000,40]]]){const d=S.today(S.view(provider(readings),mid+120000));assert.ok(d.segments.every(s=>s[0].at>mid));assert.ok(!Chart.svg(d,800,180).includes('data-actual-segment'));}
});
test('No today report shows no actual curve or comparison, while weekly history remains intact',()=>{
 const mid=T('2026-10-14T15:00:00Z'),v=S.view(provider([[mid-60000,40]]),mid+H),original=JSON.stringify(v),d=S.today(v);
 assert.deepEqual(d.points,[]);assert.deepEqual(d.segments,[]);assert.equal(d.latest,null);assert.equal(d.expected,null);assert.equal(d.delta,null);assert.equal(JSON.stringify(v),original);assert.ok(Chart.section(d).includes('No saved reports in this waking day'));assert.ok(!Chart.svg(d,800,180).includes('data-actual-current'));
});
test('Future reports are excluded and partial history is never extended to the waking boundary or now',()=>{
 const mid=T('2026-10-14T15:00:00Z'),now=mid+H,d=S.today(S.view(provider([[mid+600000,35],[mid+2*H,50]]),now));
 assert.deepEqual(d.points,[{at:mid+600000,used:35}]);assert.equal(d.segments[0].length,1);assert.equal(d.latest.at,mid+600000);assert.equal(d.firstPlottedAt,mid+600000);assert.ok(!Chart.svg(d,800,180).includes('data-actual-segment'));
});
test('A reset during today restricts the new weekly series rather than joining old cycles',()=>{
 const mid=T('2026-10-14T15:00:00Z'),fresh=provider([[mid+2*H,2]],'Claude',{start:mid+H,end:mid+H+7*24*H}),old=provider([[mid+H-60000,90]],'Claude');fresh.windows[0].weeklySamples.unshift(...old.windows[0].weeklySamples);
 const d=S.today(S.view(fresh,mid+3*H));assert.equal(d.points.length,1);assert.equal(d.points[0].used,2);assert.equal(d.plan.points[0].at,mid+H);assert.equal(d.plan.points[0].used,0);assert.ok(!d.segments.some(s=>s[0].at===mid));
});
test('An ended cycle outside today shows an empty window and no continued ideal or actual',()=>{
 const v=S.view(provider([[T('2026-10-16T23:00:00Z'),95]]),T('2026-10-18T16:00:00Z')),d=S.today(v);assert.equal(d.plan,null);assert.deepEqual(d.segments,[]);assert.equal(d.latest,null);assert.equal(d.maxUsed,v.maxUsed);assert.ok(Chart.svg(d,800,180).includes('>Now</text>'));
});
test('Missing weekly history and unconfirmed ideal have honest Today placeholders',()=>{
 const now=T('2026-10-14T19:00:00Z'),missing=S.today(S.view({name:'Codex',windows:[]},now),now),noPlan=S.today(S.view(provider([[now-60000,35]],'Codex',undefined,null),now));assert.equal(missing.available,false);assert.ok(Chart.section(missing).includes('Waking day'));assert.equal(Chart.svg(missing,800,180),'');assert.equal(noPlan.plan,null);assert.equal(noPlan.latest.used,35);
});
test('Waking-day boundaries honor the existing configured timezone without altering weekly ideal',()=>{
 const now=T('2026-10-14T06:00:00Z'),v=S.view(provider([[now-60000,35]],'Codex',undefined,{...prefs,timezone:'Etc/UTC'}),now),d=S.today(v);assert.equal(d.start,T('2026-10-13T08:00:00Z'));assert.equal(d.expected,v.expected);assert.equal(d.zone,'Etc/UTC');
});
test('Waking-day ticks use real local hours and truthful DST geometry',()=>{
 const spring={...S.dayWindow(T('2026-03-08T10:00:00Z')),window:'today'},fall={...S.dayWindow(T('2026-11-01T10:00:00Z')),window:'today'};
 assert.deepEqual(Chart.ticks(spring,800).map(t=>t.label),['8 AM','2 PM','8 PM','8 AM']);assert.deepEqual(Chart.ticks(fall,800).map(t=>t.label),['8 AM','2 PM','8 PM','2 AM','8 AM']);
 for(const d of [spring,fall]){const ticks=Chart.ticks(d,800);assert.equal(ticks[0].at,d.start);assert.equal(ticks.at(-1).at,d.end);assert.ok(ticks.every((t,i)=>i===0||t.at>ticks[i-1].at));}
});
test('An earlier over-limit report keeps the weekly y scale when today has lower usage',()=>{
 const mid=T('2026-10-14T15:00:00Z'),v=S.view(provider([[mid-600000,139],[mid+600000,3]]),mid+1200000),d=S.today(v);assert.equal(d.maxUsed,139);assert.equal(d.points[0].used,3);for(const chart of [v,d])assert.ok(Chart.svg(chart,800,180,150).includes('data-chart-y-max="150"'));assert.ok(d.segments.every(s=>s[0].at>mid));
});
test('A genuine zero report at the Pacific waking boundary is included without inventing a connecting line',()=>{
 const mid=T('2026-10-14T15:00:00Z'),d=S.today(S.view(provider([[mid,0]]),mid));assert.deepEqual(d.points,[{at:mid,used:0}]);assert.equal(d.latest.used,0);assert.equal(d.firstPlottedAt,mid);const svg=Chart.svg(d,800,180);assert.ok(svg.includes('data-actual-current'));assert.ok(!svg.includes('data-actual-segment'));
});
