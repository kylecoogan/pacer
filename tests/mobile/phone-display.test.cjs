'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),Display=require('../../build/app/mobile/phone-display.cjs'),Series=require('../../build/app/pace/weekly-series.js'),{fixture}=require('../fixtures/compact-phone-fixtures.cjs');
test('mobile graphs retain every reported point, segment, ideal curve and each provider’s independent cycle',()=>{
 const now=Date.now(),data=['Codex','Claude'].map(n=>fixture(n,'conflicts',now)),view=Display.snapshot(data,now);
 for(const [i,p]of data.entries()){const expected=Series.view(p,now),g=view.providers[i].chart;assert.deepEqual(g.points,expected.points);assert.deepEqual(g.segments,expected.segments);assert.deepEqual(g.ideal,expected.plan.points.map(p=>({at:p.at,used:p.used})));for(const field of ['start','end','now','maxUsed','expected','conflicts','gaps','decreases'])assert.equal(g[field],expected[field]);}
 for(const [i,p]of data.entries())assert.equal(view.providers[i].chart.gap,Series.view(p,now).delta);
 assert.notEqual(view.providers[0].chart.end,view.providers[1].chart.end);
});
test('mobile graph payload is an explicit numeric display allowlist, not raw history or source configuration',()=>{
 const p=fixture('Codex'),secret='SECRET_GRAPH_CANARY';p.apiKey=secret;p.settings={token:secret};p.windows[0].weeklySamples.forEach(r=>r.account=secret);p.windows[0].weeklyCycle.token=secret;
 const view=Display.snapshot([p]);assert.equal(JSON.stringify(view).includes(secret),false);assert.deepEqual(Object.keys(view.providers[0].chart.points[0]),['at','used']);
});
test('unconfirmed values display absence, and readings above 100 percent are preserved in graphs',()=>{
 assert.equal(Display.snapshot([fixture('Codex','unavailable')]).providers[0].hero.amount,null);
 const p=Display.snapshot([fixture('Codex','over-limit')]).providers[0];assert.ok(p.chart.maxUsed>100);assert.equal(p.chart.latest.used,115);
});
