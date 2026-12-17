'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Duet=require('../../build/app/providers/duet-credit.cjs');
const now=Date.parse('2026-12-20T20:00:00.000Z');
const iso=t=>new Date(t).toISOString();
const input={usedCents:1234,limitCents:20000,observedAt:iso(now),resetAt:iso(now+86400000)};
const end=Date.parse('2027-01-09T07:59:00.000Z');
test('confirmed Duet reading honors the displayed denominator and never auto-refills',()=>{
 const record=Duet.observe({...input,private:'discard'},now);
 assert.deepEqual(Duet.view(record,now),{source:'claude-desktop',observedAt:input.observedAt,resetAt:input.resetAt,expiresAt:iso(end),status:'fresh',remainingCents:18766,limitCents:20000});
 assert.equal(Duet.view(record,now+900001).status,'stale');
 assert.equal(Duet.view(record,now+86400000).status,'reset');
 assert.equal(Duet.view(record,now+86400000).remainingCents,null);
 const last=Duet.observe({...input,observedAt:iso(end-1000),resetAt:iso(end+1000)},end-1000);
 assert.equal(Duet.view(last,end).status,'expired');
 assert.equal(Duet.view(last,end).remainingCents,null);
 assert.throws(()=>Duet.observe({...input,observedAt:iso(end),resetAt:iso(end+1000)},end),RangeError);
});
test('no account inference or invalid entries',()=>{
 for(const change of [{usedCents:undefined},{limitCents:undefined},{usedCents:-1},{usedCents:20001},{usedCents:'2'},{remainingCents:2},{limitCents:50001},{limitCents:0},{usedCents:1.5},{observedAt:iso(now+1)},{observedAt:iso(now-900001)},{resetAt:iso(now)},{resetAt:iso(now+604800001)},{resetAt:'2026-12-21'}]){
  assert.throws(()=>Duet.observe({...input,...change},now),RangeError);
 }
 assert.equal(Duet.view(null,now),null);
 assert.equal(Duet.view({remainingCents:10},now),null);
 assert.equal(Duet.view(Duet.observe({...input,usedCents:20000},now),now).remainingCents,0);
});
test('desktop and phone share only allowlisted Claude credit fields, independently of quota',()=>{
 const {snapshot}=require('../../build/app/mobile/phone-display.cjs'),{fixture}=require('../fixtures/compact-phone-fixtures.cjs');
 const {account}=require('../../src/ui/companion-model.cjs'),orbit=require('../../build/app/ui/orbit-model.cjs');
 const claude=fixture('Claude','conflicts',now),codex=fixture('Codex','conflicts',now);
 const original=snapshot([claude,codex],now);
 const reading=Duet.view(Duet.observe(input,now),now);
 claude.duet=codex.duet={...reading,secret:'discard'};
 const phone=snapshot([claude,codex],now);
 assert.deepEqual(orbit.view(claude,now).duet,reading);
 assert.deepEqual(phone.providers[0].duet,reading);
 assert.deepEqual(account(phone.providers[0],now,false).duet,reading);
 assert.equal(account(phone.providers[0],now+900001,false).duet.status,'stale');
 assert.equal(account(phone.providers[0],now,true).duet.status,'stale');
 assert.equal(account(phone.providers[0],now+86400000,true).duet.remainingCents,null);
 delete phone.providers[0].duet;
 assert.deepEqual(phone,original);
});
test('Duet renders a desktop observation, suppresses old dollars and stays absent without a record',()=>{
 const {buildSync}=require('esbuild');
 const React=require('react'),server=require('react-dom/server');
 const bundle=buildSync({entryPoints:['src/ui/dashboard/duet-status.jsx'],bundle:true,write:false,platform:'node',format:'cjs',external:['react']});
 const mod={exports:{}};
 new Function('require','module','exports',bundle.outputFiles[0].text)(require('node:module').createRequire(require.resolve('../../package.json')),mod,mod.exports);
 const {DuetStatus,DuetDetails}=mod.exports;
 const render=(type,duet,at=now,name='Claude')=>server.renderToStaticMarkup(React.createElement(type,{account:{name,duet},now:at}));
 const reading=Duet.view(Duet.observe(input,now),now);
 assert.equal(render(DuetStatus,null),'');
 assert.equal(render(DuetStatus,reading,now,'Codex'),'');
 assert.match(render(DuetDetails,null),/Settings.*Usage/);
 assert.match(render(DuetStatus,reading),/187\.66.*left/);
 assert.match(render(DuetStatus,reading,now+900001),/Last.*187\.66/);
 assert.match(render(DuetDetails,reading),/12\.34.*200\.00/);
 assert.match(render(DuetStatus,reading,now+86400000),/reset/i);
 assert.doesNotMatch(render(DuetStatus,reading,now+86400000),/187\.66/);
 assert.equal(render(DuetStatus,reading,end),'');
 assert.match(render(DuetDetails,reading,end),/ended/i);
});
