'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
function fixture(){
 const sent=[],prefs={alwaysOnTop:false,orientation:'horizontal',heightOverride:null};
 const state={active:true,display:{id:444,label:'PRIVATE MONITOR'},theme:'light'};
 let busy=false;
 const fullscreen={state:()=>state,
  displays:()=>[{id:333,label:'PRIVATE DISPLAY'},{id:444,label:'PRIVATE MONITOR'}],
  enter:async(id,mode)=>{sent.push(['enter',id]);state.active=true;state.mode=mode;return true},
  setTheme:v=>{state.theme=v;sent.push(['theme',v])}
 };
 const view=require('../../build/app/mobile/mobile-window-control.cjs').create({fullscreen:()=>fullscreen,preferences:()=>prefs,
  displays:()=>[{id:444},{id:333}],current:()=>({id:444}),ready:()=>!busy,
  setOrientation:value=>{sent.push(['mode',value]);state.active=false;prefs.orientation=value},
  setHeight:value=>{sent.push(['height',value]);prefs.heightOverride=value},
  place:(anchor,monitor)=>sent.push(['place',anchor,monitor.id]),
  pin:value=>{prefs.alwaysOnTop=value;sent.push(['pin',value])}
 });
 return {view,busy:b=>busy=b,sent};
}
test('a paired screen gets a small typed set of Pacer display controls without computer or monitor names',async()=>{
 const {view,sent}=fixture();const get=()=>view({});
 const initial=await get();assert.equal(initial.mode,'fullscreen');assert.equal(initial.display,2);
 assert.equal(initial.count,2);assert.doesNotMatch(JSON.stringify(initial),/PRIVATE|444|333/);
 assert.equal((await view({theme:'dark'})).theme,'dark');
 await view({display:1});assert.deepEqual(sent.at(-1),['enter',333]);
 await view({mode:'vertical'});assert.equal((await get()).mode,'vertical');
 await view({pin:true});assert.equal((await get()).pin,true);
 await view({mode:'horizontal'});await view({height:56});await view({position:'over'});
 assert.equal((await get()).height,56);assert.deepEqual(sent.at(-1),['place','over',444]);
 await view({mode:'fullscreen'});assert.equal((await get()).mode,'fullscreen');
});
test('a paired screen can choose the dashboard window and move it without making it fullscreen',async()=>{
 const {view,sent}=fixture();
 assert.equal((await view({mode:'window'})).mode,'window');
 assert.deepEqual(sent.at(-1),['enter',null],'The window returns to its own saved place');
 assert.equal((await view({display:1})).mode,'window');assert.deepEqual(sent.at(-1),['enter',333]);
 assert.equal(await view({pin:true}),null);assert.equal(await view({height:48}),null);
 assert.equal((await view({mode:'fullscreen'})).mode,'fullscreen');
});
test('unsupported actions, hidden bridges and conflicting PC edits cannot change the window',async()=>{
 const {view,sent,busy}=fixture();
 for(const change of [null,[],{send:'quit'},{mode:'open'},{theme:'pink'},{theme:'dark',pin:true},{display:0},{position:'above'},{height:52},{height:48},{pin:1},{pin:true},{display:888},{display:'1'}])assert.equal(await view(change),null);
 busy(true);assert.equal(await view({theme:'dark'}),null);assert.deepEqual(sent,[]);
});
