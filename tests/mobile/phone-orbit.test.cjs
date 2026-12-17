'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const Display=require('../../build/app/mobile/phone-display.cjs'),Series=require('../../build/app/pace/weekly-series.js'),{fixture}=require('../fixtures/compact-phone-fixtures.cjs');
const now=Date.parse('2026-10-13T20:00:00Z'),MIN=60000,HOUR=3600000,DAY=24*HOUR,iso=t=>new Date(t).toISOString();
// Synthetic Gemini account: the same shape as Claude, with its own source and only the limits Gemini reports.
function gemini(){
 const p=fixture('Claude','ready',now);p.name='Gemini';p.manualResets={status:'unavailable'};
 p.windows=p.windows.filter(w=>w.slot!=='seven_day_fable');
 for(const w of p.windows){w.limitId='gemini';w.weeklySamples=w.weeklySamples.map(r=>({...r,limitId:'gemini',source:'Google Antigravity CLI usage'}));if(w.weeklyCycle)w.weeklyCycle=Series.cycle('Gemini',w.weeklySamples.at(-1),w.fixed.preferences);}
 return p;
}
const make=(name,variant='ready')=>name==='Gemini'?gemini():fixture(name,variant,now);
const one=p=>Display.snapshot([p],now).providers[0];
const names=list=>Display.snapshot(list,now).providers.map(p=>p.name);
const codexSession=(p,change={})=>{p.windows.push({limitId:'codex',slot:'primary',numeric:true,status:'ready',observedAt:iso(now-MIN),startAt:iso(now-2*HOUR),resetAt:iso(now+3*HOUR),remaining:55,budget:{status:'unknown'},...change});return p;};

test('each selection of providers appears once, in dashboard order',()=>{
 const combos=[['Codex'],['Claude'],['Gemini'],['Codex','Claude'],['Claude','Codex'],['Codex','Gemini'],['Gemini','Codex'],['Claude','Gemini'],['Gemini','Claude'],
  ['Codex','Claude','Gemini'],['Codex','Gemini','Claude'],['Claude','Codex','Gemini'],['Claude','Gemini','Codex'],['Gemini','Codex','Claude'],['Gemini','Claude','Codex']];
 for(const combo of combos)assert.deepEqual(names(combo.map(n=>make(n))),combo);
 assert.deepEqual(names([make('Claude'),make('Codex'),make('Claude')]),['Claude','Codex']);
 assert.deepEqual(names([{...make('Codex'),name:'Other'},make('Gemini')]),['Gemini']);
 assert.deepEqual(names([{...make('Codex'),name:'Other'}]),[]);
 assert.deepEqual(names([]),['Codex','Claude']);
});
const KEYS=['name','status','observed','current','ended','expires','week','today','allocated','used','estimated','periodEnd','dial','previous','session','fable','bank'];
const LIMIT=['kind','remaining','reset','expired','observedAt'];
test('orbit carries exactly the allowlisted fields for every provider, including placeholders',()=>{
 for(const p of [...Display.snapshot(['Codex','Claude','Gemini'].map(n=>make(n)),now).providers,...Display.snapshot([],now).providers]){
  assert.deepEqual(Object.keys(p.orbit),KEYS);assert.equal(p.orbit.name,p.name);
  assert.deepEqual(Object.keys(p.orbit.bank),['remaining','text','status']);
  for(const limit of [p.orbit.session,p.orbit.fable])if(limit)assert.deepEqual(Object.keys(limit),LIMIT);
  for(const key of ['observed','expires','periodEnd','week','today','allocated','used','dial','previous'])assert.ok(p.orbit[key]===null||Number.isFinite(p.orbit[key]),key);
  assert.deepEqual(JSON.parse(JSON.stringify(p.orbit)),p.orbit);
 }
});
test('a ready account reports worked readings and each limit keeps its own reset clock',()=>{
 assert.deepEqual(one(make('Claude')).orbit,{name:'Claude',status:'ready',observed:now-MIN,current:true,ended:false,expires:now+2*DAY,
  week:40,today:8,allocated:12,used:4,estimated:false,periodEnd:now+8*HOUR,dial:100*8/12,previous:null,
  session:{kind:'session',remaining:80,reset:now+3*HOUR,expired:false,observedAt:now-MIN},
  fable:{kind:'fable',remaining:30,reset:now+4*DAY,expired:false,observedAt:now-MIN},
  bank:{remaining:0,text:'0',status:'available'}});
});
test('only limits the provider reported appear; Fable belongs to Claude',()=>{
 const codex=one(make('Codex')).orbit;assert.equal(codex.session,null);assert.equal(codex.fable,null);assert.equal(codex.bank.remaining,2);
 const session=one(codexSession(make('Codex'))).orbit.session;assert.equal(session.remaining,55);assert.equal(session.reset,now+3*HOUR);
 const g=one(gemini()).orbit;assert.equal(g.status,'ready');assert.equal(g.week,40);assert.equal(g.session.remaining,80);assert.equal(g.fable,null);assert.deepEqual(g.bank,{remaining:null,text:'Not reported',status:'unavailable'});
 const bare=make('Claude');bare.windows=bare.windows.slice(0,1);assert.equal(one(bare).orbit.session,null);assert.equal(one(bare).orbit.fable,null);
 const stray=make('Codex');stray.windows.push({...make('Claude').windows[2]});assert.equal(one(stray).orbit.fable,null);
});
test('exhausted limits report zero, not absence',()=>{
 const limits=one(make('Claude','limits')).orbit;assert.equal(limits.session.remaining,0);assert.equal(limits.fable.remaining,0);assert.equal(limits.week,40);
 const week=one(make('Codex','over-limit')).orbit;assert.equal(week.week,0);assert.equal(week.status,'ready');
 const over=one(make('Codex','large-negative')).orbit;assert.equal(over.today,-123.45);assert.equal(over.dial,0);
});
test('an expired short limit loses its reading while the week and Fable stay current',()=>{
 const p=make('Claude');p.windows[1].resetAt=iso(now);const o=one(p).orbit;
 assert.deepEqual(o.session,{kind:'session',remaining:null,reset:now,expired:true,observedAt:now-MIN});
 assert.equal(o.week,40);assert.equal(o.fable.remaining,30);assert.equal(o.current,true);
});
test('stale, ended, signed-out and missing accounts make no current capacity claim',()=>{
 const none=o=>{assert.equal(o.current,false);for(const k of ['week','today','allocated','used','dial'])assert.equal(o[k],null,k);assert.equal(o.session?.remaining??null,null);assert.equal(o.fable?.remaining??null,null);};
 const stale=one(make('Claude','stale')).orbit;none(stale);assert.equal(stale.status,'stale');assert.equal(stale.previous,40);assert.equal(stale.session.reset,now+3*HOUR);
 const aged=Display.snapshot([make('Claude')],now+16*MIN).providers[0].orbit;none(aged);assert.equal(aged.status,'stale');assert.deepEqual(aged.bank,{remaining:null,text:'Stale',status:'stale'});
 const ended=Display.snapshot([make('Codex')],now+3*DAY).providers[0].orbit;none(ended);assert.equal(ended.status,'reset');assert.equal(ended.ended,true);assert.equal(ended.expires,now+3*DAY);
 const out=make('Claude','offline');out.collection.actionRequired='sign-in';const signin=one(out).orbit;none(signin);assert.equal(signin.status,'signin');
 const missing=one(make('Codex','unavailable')).orbit;none(missing);assert.equal(missing.status,'unavailable');assert.equal(Display.snapshot([],now).providers[0].orbit.status,'offline');assert.equal(missing.observed,null);assert.equal(missing.expires,null);assert.equal(missing.previous,null);
 const future=make('Claude');for(const w of future.windows)w.observedAt=iso(now+MIN);future.collection.sourceObservedAt=iso(now+MIN);none(one(future).orbit);
});
test('a missing or estimated daily baseline is never presented as a measured budget',()=>{
 const o=one(make('Codex','missing-baseline')).orbit;assert.equal(o.week,40);for(const k of ['today','allocated','used','dial','periodEnd'])assert.equal(o[k],null);
 const p=make('Codex');p.windows[0].budget.basis='First reading estimate';assert.equal(one(p).orbit.estimated,true);
});
test('a bank count without a verified source stays unconfirmed',()=>{
 const p=make('Codex');p.manualResets.verified=false;assert.deepEqual(one(p).orbit.bank,{remaining:null,text:'Unknown',status:'unknown'});
});
test('no source string reaches the phone, whichever field carries it',()=>{
 const canary='PRIVATE_CANARY',walk=(o,path,out)=>{for(const [k,v]of Object.entries(o))if(typeof v==='string')out.push([...path,k]);else if(v&&typeof v==='object')walk(v,[...path,k],out);return out;};
 const clone=v=>JSON.parse(JSON.stringify(v)),leaks=[];let checked=0;
 const samples=[...['ready','stale','conflicts'].flatMap(v=>['Codex','Claude'].map(n=>make(n,v))),gemini()];
 for(const base of samples){
  const w=base.windows[0];
  Object.assign(base,{reason:'r',settings:{apiKey:'k'},account:{email:'e'},sourceDetails:{token:'t'},notices:[{text:'n'}],agent:{prompt:'p'}});
  Object.assign(base.collection,{reason:'r',path:'C:/x'});Object.assign(base.manualResets,{reason:'r',credits:[{title:'t',description:'d',resetType:'x',expiresAt:(now+DAY)/1000}]});
  for(const row of [w,w.lastKnown].filter(Boolean))Object.assign(row,{reason:'r',weeklyAllowanceError:'e',weeklyHistory:{error:'e',origin:'o'},
   weeklyAllowances:[{day:'2026-10-12',conflict:true,reason:'c',basis:'b'},{day:'2026-10-13',conflict:true,reason:'c',basis:'b'}]});
  for(const path of walk(base,[],[])){
   if(path.at(-1)==='timezone')continue; // A schedule zone must be a valid IANA name, so it cannot carry free text.
   const copy=clone(base),leaf=path.slice(0,-1).reduce((o,k)=>o[k],copy);leaf[path.at(-1)]=canary;checked++;
   if(JSON.stringify(Display.snapshot([copy],now)).includes(canary))leaks.push(base.name+' '+path.join('.'));
  }
 }
 assert.ok(checked>200);assert.deepEqual([...new Set(leaks)],[]);
});
test('sanitized text still explains itself and distinguishes weekly cycles',()=>{
 const p=make('Codex'),later=make('Codex');p.windows[0].weeklyAllowanceError='x';
 const view=one(p);assert.equal(view.allowances.reason,'Saved daily baselines could not be confirmed.');assert.equal(view.manualResets.aria,'Manual weekly resets left: 2. Verified count.');
 assert.equal(view.chart.sourceState,'connected');assert.equal(view.allowances.cycle.key,view.chart.cycle.key);
 later.windows[0].weeklyCycle={...later.windows[0].weeklyCycle,resetAt:iso(now+4*DAY)};assert.notEqual(one(later).chart.cycle.key,view.chart.cycle.key);
});
test('the flat weekly chart and allowance days stay complete for all three providers',()=>{
 for(const p of [make('Codex','conflicts'),make('Claude','conflicts'),gemini()]){
  const expected=Series.view(p,now),days=Series.allowanceDays(expected,now),got=one(p);assert.ok(expected.points.length>=3);assert.ok(days.days.length>=7);
  assert.deepEqual(got.chart.points,expected.points);assert.deepEqual(got.chart.segments,expected.segments);
  assert.deepEqual(got.allowances.days.map(d=>[d.day,d.allowance,d.actual.used,d.actual.status]),days.days.map(d=>[d.day,d.allowance,d.actual.used,d.actual.status]));
 }
});
