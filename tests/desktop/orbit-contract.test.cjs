'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('../fixtures/weighted-fixtures.cjs');
const {view}=require('../../build/app/ui/orbit-model.cjs');
const now=Date.parse('2026-10-13T20:00:00Z');
test('Orbit measures the daily slice against its own budget and the weekly meter against the account limit',()=>{
 const raw=fixture('Codex','weighted',now),w=raw.windows[0];
 const account=view(raw,now);
 assert.equal(account.week,64);
 assert.equal(account.today,w.budget.today);
 assert.equal(account.used,6);
 assert.equal(account.allocated,w.budget.allocation);
 assert.equal(account.dial,100*w.budget.today/w.budget.allocation);
 assert.equal(account.expires,Date.parse(w.resetAt));
 assert.equal(account.bank.remaining,null);
 assert.equal(account.current,true);
});
const {nextResets,graphRows,pathToFull}=require('../../build/app/ui/orbit-model.cjs');
test('reset ledger sorts actual windows, skips unreported limits and retains the Fable sublimit separately',()=>{
 const claude=fixture('Claude','weighted',now),codex=fixture('Codex','weighted',now);
 claude.windows[2].resetAt=new Date(now+36*3600000).toISOString();
 const rows=nextResets([view(codex,now),view(claude,now)],now);
 assert.deepEqual(rows.map(r=>r.kind),['session','fable','week','week']);
 assert.deepEqual(rows.map(r=>r.name),['Claude','Claude','Claude','Codex']);
 assert.equal(rows[0].remaining,70);
 assert.equal(nextResets([view({...claude,windows:claude.windows.slice(0,1)},now)],now).length,1);
});
test('history compares elapsed cycle fractions without connecting gaps or pretending a day is zero',()=>{
 const p=fixture('Codex','weighted',now),a=view(p,now);
 const graph=graphRows(a,now);
 assert.equal(graph.segments.length,2);
 assert.equal(graph.segments.at(-1)[0].amount,36);
 assert.ok(Math.abs(graph.segments.at(-1)[0].x-(4-1/1440)/7)<1e-6);
 assert.equal(graph.days.find(d=>d.current).used,6);
 assert.equal(graph.days.find(d=>d.current).budget,a.allocated);
 assert.equal(graph.days[0].used,null);
 assert.equal(graph.days.at(-1).future,true);
});
test('end of week removes current guidance and keeps the old chart distinct',()=>{
 const p=fixture('Codex','weighted',now),end=Date.parse(p.windows[0].resetAt);
 const a=view(p,end);
 assert.equal(a.status,'reset');assert.equal(a.today,null);assert.equal(a.week,null);
 assert.equal(graphRows(a,end).ended,true);assert.deepEqual(nextResets([a],end),[]);
});
test('the line to 100% runs from the last reading to the reset and only while there is usage left',()=>{
 const p=fixture('Codex','weighted',now),graph=graphRows(view(p,now),now);
 assert.deepEqual(pathToFull(graph),[graph.latest,{x:1,amount:100}]);
 assert.equal(pathToFull({...graph,latest:null}),null);
 assert.equal(pathToFull({...graph,latest:{...graph.latest,amount:100}}),null);
 const end=Date.parse(p.windows[0].resetAt);
 assert.equal(pathToFull(graphRows(view(p,end),end)),null);
});
