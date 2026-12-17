'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),Module=require('node:module');
const ui=path.join(__dirname,'../../src/ui/dashboard');
const esbuild=require('esbuild');
const {fixture}=require('../fixtures/weighted-fixtures.cjs');
const now=Date.parse('2026-10-13T20:00:00Z');
// Render the shipped components. Run npm run test:desktop for the actual geometry.
const source=`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
import {AccountCard,LimitDial} from './accounts.jsx';import {view} from '../orbit-model.cjs';
const noop=()=>{};
export const card=(raw,now)=>renderToStaticMarkup(<AccountCard a={view(raw,now)} now={now} open={noop} settings={noop}/>);
export const phone=row=>renderToStaticMarkup(<LimitDial a={{name:'Claude'}} row={row} open={noop} caption="2h"/>);`;
const built=esbuild.buildSync({stdin:{contents:source,resolveDir:ui,loader:'jsx'},bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',loader:{'.css':'empty'},logLevel:'silent'});
const bundle=new Module(path.join(ui,'adaptive-test.cjs'));bundle.paths=module.paths;
bundle._compile(built.outputFiles[0].text,bundle.id);
const {card,phone}=bundle.exports;
const limits=html=>[...html.matchAll(/<button[^>]*data-limit="(\w+)".*?<\/button>/gs)].map(([text,kind])=>({kind,text}));
const bar=text=>text.match(/class="limit-bar"[^>]*><i style="width:([\d.]+)%"/)?.[1];

test('each desktop limit carries a bar that agrees with its dial and its one readable value',()=>{
 const rows=limits(card(fixture('Claude','weighted',now),now));
 assert.deepEqual(rows.map(r=>[r.kind,bar(r.text)]),[['session','70'],['week','44'],['fable','100']]);
 for(const {text} of rows){
  assert.equal(text.match(/<strong/g).length,1);
  assert.match(text,new RegExp('<strong[^>]*>'+bar(text)+'%</strong>'));
  assert.match(text,new RegExp('data-left="'+bar(text)+'"'));
 }
});
test('a missing reading has no bar, while an exhausted limit has an empty one',()=>{
 const raw=fixture('Claude','weighted',now);
 raw.windows[1].resetAt=new Date(now-1000).toISOString();
 Object.assign(raw.windows[2],{remaining:0,used:100});
 const rows=Object.fromEntries(limits(card(raw,now)).map(r=>[r.kind,r.text]));
 assert.doesNotMatch(rows.session,/limit-bar/);assert.match(rows.session,/Reset pending/);
 assert.equal(bar(rows.fable),'0');assert.match(rows.fable,/at limit/);
});
test('the phone dial keeps its caption and data without the desktop bar',()=>{
 const html=phone({kind:'week',remaining:44,reset:now});
 assert.doesNotMatch(html,/limit-bar/);
 assert.match(html,/data-left="44"/);assert.match(html,/class="limit-used">2h</);assert.match(html,/class="limit-label">Weekly</);
});
