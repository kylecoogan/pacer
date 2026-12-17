'use strict';
const assert=require('node:assert/strict');
module.exports=async function verify({surface,fromApp,sample,fixtureNet,wait}){
 // Keep the fictional test week inside the offer even after January 2027.
 const originalClock=Date.now,start=originalClock(),baseTime=Date.parse('2026-12-16T20:00:00.000Z');
 Date.now=()=>baseTime+originalClock()-start;
 const Setup=fromApp('settings/setup.cjs');
 const base=Setup.defaults(),saved=[];
 let settings=Setup.validate({...base,providers:['Codex','Claude'],agents:{...base.agents,enabled:true,clients:['codex'],allowed:['Codex','Claude']}});
 let count=0,editing=false,conflict=null;
 const display={mode:'fullscreen',theme:'dark',count:2,display:1,height:null,pin:true};
 const controls=fromApp('mobile/mobile-controls.cjs').create({
  settings:()=>settings,apply:next=>{
   if(conflict)throw Object.assign(Error('Do not expose a private OS failure'),{code:conflict});
   settings=next;saved.push(next);
   data.find(d=>d.name==='Claude').duet=fromApp('providers/duet-credit.cjs').observe({usedCents:2730,limitCents:50000,
    observedAt:new Date(Date.now()-120000).toISOString(),resetAt:new Date(Date.now()+86400000).toISOString()});
   share.notify();
  },editing:()=>editing,
  windowControl:async edit=>Object.assign(display,edit),
  refresh:async()=>{count++;return {failed:['Claude']}},
  check:async name=>name==='Gemini'?'signin':'connected',
  agentInfo:()=>({connected:['codex'],detected:['codex','claude'],command:'PRIVATE_PATH'})
 });
 // Exercise the actual loading and failure screens without changing the PC.
 const run=controls.run;
 let settingsReply=null;
 controls.run=(action,input)=>action==='settings'&&settingsReply?settingsReply():run(action,input);
 const data=sample(),share=fromApp('mobile/mobile-share.cjs').create({controls,dashboard:()=>data.filter(d=>settings.providers.includes(d.name)),getNetworks:()=>[fixtureNet],heartbeat:250});
 const state=await share.start(fixtureNet.address,{pair:true});
 const {win,wc,js,click,capture,show,ready}=surface();
 const select=(query,value)=>js(`(()=>{const target=document.querySelector(${JSON.stringify(query)});target.value=${JSON.stringify(value)};target.dispatchEvent(new Event('change',{bubbles:true}));return true})()`).then(()=>wait(95));
 const layout=async (page,shots=true)=>{
  for(const [w,h] of [[390,844],[320,568],[430,932],[844,390],[568,320],[768,1024]]){
   win.setContentSize(w,h);await wait(125);
   const issues=await js(`(()=>{
    const f=document.querySelector('#settings'),r=f.getBoundingClientRect(),main=f.querySelector('main');
    const errors=[];
    if(r.width>innerWidth+1||r.bottom>innerHeight+1||main.clientHeight<75||main.scrollWidth>main.clientWidth+2||f.scrollWidth>f.clientWidth+2)errors.push(['container',main.clientHeight,main.scrollWidth,main.clientWidth,r.bottom]);
    for(const el of f.querySelectorAll('button,select,label,h1,h2,#notice,.line,.intro,.pace-choices')){
     if(!el.getClientRects().length)continue;
     const b=el.getBoundingClientRect();
     if(b.left< -1||b.right>innerWidth+1||el.scrollWidth>el.clientWidth+3)errors.push([el.id||el.className||el.tagName,el.scrollWidth,el.clientWidth]);
    }
    return errors;
   })()`);
   console.log('Settings',page,w,h,JSON.stringify(issues.slice(0,4)));
   if(shots&&[390,320,844].includes(w))await capture('settings-'+page+'-'+w);
   if(issues.length)problems.push([page,w,h,...issues.slice(0,4)]);
  }
  win.setContentSize(390,844);await wait(95);
 };
 const problems=[];
 const returnToSelector=async screen=>{
  const before=saved.length;
  assert.equal(await js('document.querySelectorAll("#back-to-settings").length'),1,screen+' must have one Back button, even when the editor is hidden');
  const selector=await js(`(()=>{const el=[...document.querySelectorAll('#back-to-settings')].find(el=>el.getClientRects().length&&el.closest('dialog')===document.querySelector('dialog[open]'));return el?{label:el.getAttribute('aria-label')||el.innerText,w:el.offsetWidth,h:el.offsetHeight,visible:el.getBoundingClientRect().top>=0&&el.getBoundingClientRect().bottom<=innerHeight}:null})()`);
  assert.ok(selector,screen+' must offer Back to settings without closing the settings selector');
  assert.match(selector.label,/settings/i);
  assert.ok(selector.visible&&selector.h>=32&&selector.w>=40,screen+' Back button must be visible and tappable '+JSON.stringify(selector));
  await js(`[...document.querySelectorAll('#back-to-settings')].find(el=>el.getClientRects().length&&el.closest('dialog')===document.querySelector('dialog[open]')).click()`);await wait(155);
  await ready('!!document.querySelector("dialog[open] #desktop-settings")','Missing settings selector after '+screen);
  assert.equal(saved.length,before,'Back should never save an edit');
 };
 try{
  wc.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 EdgiOS/132.0 Mobile/15E148 Safari/605.1.15');
  await win.loadURL(state.url);await show();
  await ready('!!document.querySelector("#connection-menu")','Not paired');
  const device=share.state().devices[0];
  await click('#connection-menu');await capture('permission-before');
  assert.ok(await js('!!document.querySelector(".home-guide")'),'Pairing and phone options need the Home Screen instructions');
  assert.ok(await js('document.querySelector("dialog").innerText.includes('+JSON.stringify(device.id.slice(-8).toUpperCase())+')'),'Match this phone to the entry on the computer');
  assert.ok(!await js('document.querySelector("#desktop-settings")'),'Read-only devices never get the settings editor');
  await click('.home-guide>summary');
  assert.equal(await js('document.querySelector(".home-guide select").value'),'Edge');
  assert.match(await js('document.querySelector(".home-guide").innerText'),/Edge/);
  for(const name of ['Chrome','Firefox','Safari','Other','Edge']){
   await select('.home-guide select',name);
   assert.match(await js('document.querySelector(".home-steps").innerText'),/Add to Home Screen/);
  }
  await js('document.querySelector(".home-guide").scrollIntoView({block:"start"})');await capture('add-to-home');
  await click('dialog button[aria-label=Close]');await click('#retry');assert.equal(count,0);
  assert.equal(share.setControl(device.id,true),true);
  await ready('document.querySelector("#retry:not(:disabled)")?.getAttribute("aria-label")?.includes("providers")','No permission update without a reload');
  await click('#retry');
  await ready('document.body.innerText.includes("Claude") && !!document.querySelector(".phone-result")','No provider refresh result');
  assert.match(await js('document.querySelector(".phone-result").innerText'),/Claude/);
  assert.equal(count,1);
  await click('#connection-menu');
  await click('#computer-display');
  await ready('!!document.querySelector("#desktop-mode")','Missing desktop display controls');
  await select('#desktop-mode','horizontal');await select('#desktop-height','56');await select('#desktop-monitor','2');
  assert.equal(display.height,56);assert.equal(display.display,2);
  await returnToSelector('Computer display');
  await capture('settings-selector');
  let unblock;
  settingsReply=()=>new Promise(resolve=>{unblock=resolve});
  await click('#desktop-settings');
  await ready('!!document.querySelector(".fetch-settings [role=status]")','No loading screen');
  await returnToSelector('Loading computer settings');
  unblock(await run('settings',{}));
  settingsReply=()=>({status:409,body:{error:'editing'}});
  await click('#desktop-settings');
  await ready('!!document.querySelector(".fetch-settings [role=alert]")','No settings error screen');
  await returnToSelector('Settings loading error');
  settingsReply=null;
  for(const [text,screen] of [['Detailed charts','Usage history'],['Today','Usage details']]){
   await js('Array.from(document.querySelectorAll("dialog[open] button")).find(b=>b.innerText.includes('+JSON.stringify(text)+')).click()');
   await wait(200);
   await returnToSelector(screen);
  }
  await click('#computer-display');await ready('!!document.querySelector("#desktop-mode")','Cannot reopen display');
  await click('dialog button[aria-label=Close]');await click('#connection-menu');
  await click('#desktop-settings');
  await ready('!!document.querySelector("#guide-waking")','No phone settings loaded');
  await layout('usage');
  assert.equal(await js('document.querySelectorAll("#duet-entry,#duet-used,#confirm-duet").length'),0,'No manual balance fields on any screen.');
  assert.match(await js('document.querySelector(".duet-hint").innerText'),/automatically/);
  assert.equal(await js('!!document.querySelector("#gemini-login")'),false,'Never start a sign-in from a remote device');
  await click('#Gemini');
  await click('#guide-waking');await click('#change-hours');await click('#customize-days');await layout('custom',false);
  await click('#guide-waking');await click('#agents-page');await layout('agents');
  await select('#reserve','6');await click('#client-claude');
  const priorOffset=await js('(()=>{const el=document.querySelector("#settings main");el.scrollTop=100;return el.scrollTop})()');
  await returnToSelector('Computer settings');
  await capture('selector-with-draft');
  assert.ok(await js('!!document.querySelector("#unsaved-settings")'),'Show changes waiting for Save');
  assert.equal(await js('document.activeElement.id'),'desktop-settings','Return focus to the item just visited');
  await click('#computer-display');
  await ready('!!document.querySelector("#desktop-mode")','No display controls with a draft');
  win.setContentSize(568,320);await wait(160);await capture('display-landscape');
  await returnToSelector('Landscape display');
  win.setContentSize(390,844);await wait(175);
  await click('#desktop-settings');await ready('!!document.querySelector("#reserve")','Return should remember Local agents');
  assert.equal(await js('document.querySelector("#reserve").value'),'6');
  assert.equal(await js('document.querySelector("#client-claude").checked'),true);
  assert.equal(await js('document.querySelector("#settings main").scrollTop'),priorOffset,'Preserve scroll in an unfinished form');
  assert.equal(saved.length,0,'The round trip must not commit edits');
  console.log('PASS direct return from display, history, usage details, and computer settings with unsaved draft, tab and scroll intact');
  await click('#shortcuts-page');await layout('shortcuts');
  for(const mark of ['[',']','\\']){
   assert.ok(await js('Array.from(document.getElementById("peek-key").options).some(o=>o.value==='+JSON.stringify(mark)+')'),'Phone picker missing '+mark);
   await select('#peek-key',mark);
   assert.equal(await js('document.querySelector("#save").disabled'),true,'Unconfirmed plain key must not reach the PC');
   assert.match(await js('document.querySelector(".single-key-prompt").innerText'),/typing|type/i);
   if(mark==='['){
    await layout('single-key');
    await returnToSelector('Unconfirmed shortcut');
    await click('#desktop-settings');
    await ready('!!document.querySelector(".single-key-prompt")','Keep a pending key choice when returning from Settings');
    assert.equal(await js('document.querySelector("#save").disabled'),true,'Returning cannot bypass key confirmation');
    win.setContentSize(320,568);await wait(130);await click('[data-use=cancel]');
    await select('#peek-key','[');await wait(130);await capture('single-choice-small');
    assert.ok(await js('document.querySelector(".key-decisions").getBoundingClientRect().bottom<=document.querySelector("#settings main").getBoundingClientRect().bottom+1'),'Small phone should reveal the single-key choices when prompted.');
    win.setContentSize(390,844);await wait(90);
   }
   await click('[data-use=cancel]');
   assert.equal(await js('document.querySelector("#peek-key").value'),'');
  }
  await select('#peek-key','[');await click('[data-use=alone]');
  assert.equal(await js('document.querySelector("#save").disabled'),false);
  await select('#toggle-key',']');await click('[data-use=modified]');
  assert.equal(await js('document.querySelectorAll(".phone-keys .key-modifiers button[aria-pressed=true]").length'),2);
  await select('#peek-key','F8');
  editing=true;await click('#save');assert.equal(saved.length,0);
  assert.match(await js('document.querySelector("#notice").innerText'),/computer/i);
  editing=false;
  for(const [code,reason] of [['shortcut_peek',/F8.*Hold to peek/],['shortcut_toggle',/Ctrl\+Alt\+\].*Press to toggle/]]){
   conflict=code;await click('#save');await wait(180);
   const problem=await js('document.querySelector("#notice").innerText');
   assert.match(problem,reason);assert.doesNotMatch(problem,/private OS failure/);assert.equal(saved.length,0);
   assert.equal(await js('document.querySelector("#toggle-key").value'),']');
  }
  conflict=null;await click('#save');
  await ready('!document.querySelector("#settings")','Save did not return to the dashboard');
  assert.equal(saved[0].duet,undefined,'Personal usage data cannot come from a settings edit.');
  await ready('document.querySelector(".phone-duet")?.innerText.includes("472.70")','No Duet reading after save');
  assert.deepEqual(saved[0].providers,['Codex','Claude','Gemini']);
  for(const [width,height] of [[320,568],[375,550],[390,844],[390,660],[430,932],[844,390],[568,320],[768,1024]]){
   win.setContentSize(width,height);await wait(160);
   const fit=await js(`({height:innerHeight,scroll:document.documentElement.scrollHeight,wide:document.documentElement.scrollWidth>innerWidth+1,count:document.querySelectorAll("[data-limit]").length,duet:Math.max(...[...document.querySelectorAll(".phone-duet,.short-duet")].map(b=>b.getBoundingClientRect().height)),last:document.querySelector('[data-provider="Gemini"]').getBoundingClientRect().bottom})`);
   if(fit.scroll>height+1||fit.wide||fit.last>height+1||fit.count!==7||fit.duet<22)problems.push(['Duet plus seven limits',width,height,fit]);
   if([320,390,568].includes(width))await capture('duet-on-phone-'+width+'-'+height);
  }
  win.setContentSize(390,844);await wait(160);
  await capture('duet-on-phone');
  await click('.phone-duet');assert.match(await js('document.querySelector("dialog").innerText'),/\$27\.30/);
  await click('dialog button[aria-label=Close]');
  assert.equal(saved.length,1);assert.equal(saved[0].agents.reserve,6);assert.equal(saved[0].shortcuts.peek,'F8');
  assert.equal(saved[0].shortcuts.toggle,'Control+Alt+]');
  assert.deepEqual(saved[0].agents.clients,['codex','claude']);assert.equal(saved[0].schedule.startHour,7);assert.equal(saved[0].schedule.endHour,23);
  await click('#connection-menu');
  await js(`[...document.querySelectorAll('dialog [aria-label=Theme] button')].find(b=>b.innerText==='Light').click()`);await wait(120);
  await click('#desktop-settings');await ready('!!document.querySelector("#save")','Settings cannot reopen');
  await layout('light');
  await click('#agents-page');await select('#reserve','9');
  assert.equal(share.setControl(device.id,false),true);
  await ready('!document.querySelector("#settings") && !!document.querySelector("[data-provider=Claude]")','Revoking must close settings and keep usage');
  assert.equal(saved.length,1);
  await click('#connection-menu');assert.ok(!await js('document.querySelector("#desktop-settings")'));
  await click('dialog button[aria-label=Close]');
  assert.equal(share.state().devices.length,1);
  assert.equal(share.setControl(device.id,true),true);
  await ready('document.querySelector("#retry")?.getAttribute("aria-label")?.includes("providers")','No reapproval');
  await click('#connection-menu');await click('#desktop-settings');
  await ready('!!document.querySelector("#save")','Settings unavailable after approval');
  await click('#agents-page');await select('#reserve','10');await returnToSelector('First unsaved draft');
  await click('#discard-settings');
  assert.ok(await js('!document.querySelector("#settings,#unsaved-settings")'),'Discard must clear the parked form');
  await click('#desktop-settings');await ready('!!document.querySelector("#save")','No new form after discard');
  await click('#agents-page');assert.equal(await js('document.querySelector("#reserve").value'),'6');
  await select('#reserve','11');await returnToSelector('Second unsaved draft');
  await click('dialog button[aria-label=Close]');
  await js('window.draftCheck=document.documentElement.dataset.pacerBuild;document.documentElement.dataset.pacerBuild="aaaaaaaaaaaaaaaa"');
  share.notify();await wait(600);
  assert.ok(await js('!!window.draftCheck&&!!document.querySelector("#connection-menu[data-unsaved]")'),'Do not reload over a hidden draft');
  await js('document.documentElement.dataset.pacerBuild=window.draftCheck');await click('#connection-menu');
  assert.equal(share.setControl(device.id,false),true);
  await ready('!document.querySelector("#settings,#desktop-settings,#unsaved-settings")','Revoke must discard every parked edit');
  assert.equal(saved.length,1,'Discarding and revoking must not submit changes');
  await click('dialog button[aria-label=Close]');
  console.log('PASS Back from loading and errors, explicit discard, update deferral, and revocation of a hidden draft');
  assert.ok(await js('/^[a-f0-9]{16}$/.test(document.documentElement.dataset.pacerBuild)'),'The served phone page must carry the same build ID as display responses');
  await click('#connection-menu');
  await js('window.oldView=true;document.documentElement.dataset.pacerBuild="aaaaaaaaaaaaaaaa"');
  share.notify();await wait(550);assert.ok(await js('!!window.oldView'),'Never interrupt an active dialog during an upgrade.');
  await click('dialog button[aria-label=Close]');
  await ready('!window.oldView && document.readyState==="complete"','No automatic page reload on a changed build');
  await show();await ready('!!document.querySelector("[data-provider=Claude]")','The updated phone app must remain paired.');
  assert.equal(share.state().devices.length,1);
  assert.deepEqual(problems,[],'Settings must fit the phone and leave room for the active form');
  console.log('PASS per-browser control, one-time grant, revocation, read-only refresh, partial live refresh, Home Screen guide, custom pace, agent choices, shortcuts, busy computer and theme');
 }finally{Date.now=originalClock;win.destroy();await share.stop()}
};
