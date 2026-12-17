'use strict';
const path=require('node:path'),assert=require('node:assert/strict');
module.exports=async function recorder({makeWindow,fromApp,root,out,pause,ipcMain}){
 const defaults=fromApp('settings/setup.cjs').defaults(),saves=[],asked=[];
 const {w,wc,js,capture,until,click,key}=makeWindow('setup-preload.cjs',940,680);
 let finishSlow;
 ipcMain.handle('pacer-setup',(_,method,input)=>{
  if(method==='init')return {...defaults,completed:true,theme:'dark',page:'shortcuts',platform:'win32',
   providers:['Codex','Claude'],shortcuts:{peek:'F7',toggle:'F9'},agentInfo:{detected:[]}};
  if(method==='detect')return 'connected';
  if(method==='key-test'){
   asked.push(input);if(input==='F11')return new Promise(resolve=>{finishSlow=resolve});
   return input!=='F10';
  }
  if(method==='save'){saves.push(fromApp('settings/setup.cjs').validate(input));return {saved:true}}
  throw Error('Unexpected recorder operation '+method);
 });
 const send=async(code,key,mods={},type='keydown')=>{
  await js('document.activeElement.dispatchEvent(new KeyboardEvent('+JSON.stringify(type)+','+JSON.stringify({code,key,...mods,bubbles:true,cancelable:true})+'))');await pause(45);
 };
 const msg=()=>js('document.querySelector("#key-message").innerText');
 const active=()=>js('document.querySelector("#record-peek").getAttribute("aria-pressed")==="true"');
 const caps=()=>js('[...document.querySelectorAll("#record-peek kbd")].map(k=>k.innerText).join("+")');
 try{
  await w.loadFile(path.join(root,'setup.html'));
  await until('!!document.querySelector("#record-peek")','Shortcut editor unavailable');
  await js('document.fonts.ready.then(()=>true)');
  await capture('idle');
  await click('#record-peek');
  await send('KeyP','p',{ctrlKey:true});await capture('print');
  console.log('Ctrl+P',await msg(),'listening',await active());
  assert.match(await msg(),/Ctrl\+P.*print.*Ctrl\+Alt\+P/i);
  assert.equal(await active(),true,'Rejected keys must allow an immediate retry.');
  assert.deepEqual(asked,[],'Impossible combinations should never reach the OS.');
  await send('Backspace','Backspace',{ctrlKey:true});
  assert.match(await msg(),/Ctrl\+Backspace.*Clear/i);
  await key('Escape');assert.equal(await caps(),'F7');
  assert.equal(await active(),false);
  console.log('PASS rejected keys, correction and cancellation preserve the old binding');
  await click('#record-peek');
  await send('ControlLeft','Control',{ctrlKey:true});
  assert.match(await msg(),/hold Ctrl.*press/i);
  await send('AltLeft','Alt',{ctrlKey:true,altKey:true});
  await send('AltLeft','Alt',{ctrlKey:true},'keyup');assert.equal(await caps(),'Ctrl');
  await send('ControlLeft','Control',{},'keyup');
  assert.match(await msg(),/before you let go/i);
  await key('F9');assert.match(await msg(),/F9.*already.*toggle/i);assert.equal(await active(),true);
  await key('F10');assert.match(await msg(),/F10.*unavailable.*Windows/i);assert.equal(await active(),true);
  await key('F11');await send('KeyC','c',{ctrlKey:true});
  assert.match(await msg(),/Ctrl\+C.*Copy/);
  assert.ok(finishSlow);finishSlow(true);await pause(80);
  assert.equal(await active(),true,'A late successful probe cannot replace the newer rejected key.');
  await key('F8');assert.equal(await caps(),'F8');assert.equal(await active(),false);
  console.log('PASS partial modifier release, duplicate action, busy OS, late result and retry');
  await click('#record-peek');
  await js('window.dispatchEvent(new Event("blur"))');await pause(50);
  assert.equal(await active(),false);
  assert.match(await msg(),/stopped.*another app|stopped.*focus/i);
  assert.equal(await caps(),'F8');
  assert.ok(await js('!!document.getElementById("choose-peek")'),'Choose keys must work if the OS intercepts a shortcut.');
  await click('#choose-peek');
  assert.equal(await js('document.activeElement.id'),'peek-key','Keyboard focus follows the chooser instead of moving to the document.');
  const select=async value=>{
   await js('(()=>{const s=document.querySelector("#peek-key");s.value='+JSON.stringify(value)+';s.dispatchEvent(new Event("change",{bubbles:true}));return s.value})()');await pause(80);
  };
  await select('F10');await click('#check-peek');
  assert.match(await msg(),/F10.*unavailable.*Windows/);await capture('chooser');
  assert.ok(await js('!!document.querySelector("#peek-key")'),'Recover without reopening the picker.');
  await select('[');await click('#check-peek');
  assert.equal(await js('!!document.querySelector("[data-use=alone]")'),true);
  await click('[data-use=cancel]');assert.equal(await caps(),'F8');
  await click('#choose-peek');await select(']');await click('#peek-Control');await click('#check-peek');
  assert.equal(await caps(),'Ctrl+]');
  assert.equal(await js('document.activeElement.id'),'record-peek','Return focus to edited binding after a check.');
  await click('#record-peek');await key('F8');
  console.log('PASS blur gives an explanation and the chooser checks a combination without receiving its keystroke');
  for(const [code,mark] of [['Backslash','\\'],['BracketLeft','['],['BracketRight',']']]){
   await click('#record-peek');
   const count=asked.length;
   await send(code,mark);
   assert.equal(await js('!!document.querySelector("[data-use=alone]")'),true,'Missing explicit single-key choice for '+mark);
   assert.equal(await js('document.getElementById("save").disabled'),true);
   assert.equal(asked.length,count,'Wait for consent before probing a plain key.');
   assert.match(await js('document.querySelector(".single-key-prompt").innerText'),/typing.*other apps/i);
   if(code==='Backslash')await capture('single');
   await click('[data-use=modified]');
   assert.equal(await caps(),'Ctrl+Alt+'+mark);
   await click('#record-peek');await send(code,mark);await click('[data-use=cancel]');
   assert.equal(await caps(),'Ctrl+Alt+'+mark);
   await click('#record-peek');await send(code,mark);await click('[data-use=alone]');
   assert.equal(await caps(),mark);
   await click('#try-keys');
   await send(code,mark);assert.equal(await js('document.querySelector("[data-try]").dataset.try'),'peek');
   await send(code,mark,{},'keyup');assert.equal(await js('document.querySelector("[data-try]").dataset.try'),'idle');
   await key('Escape');
   await click('#record-peek');await key('F8');
  }
  for(const [width,height] of [[1366,768],[820,650],[620,520],[420,740],[320,610]]){
   w.setContentSize(width,height);await pause(110);
   const inspect=async name=>{
    const bad=await js(`[...document.querySelectorAll('#settings main,.key-row,.keyboard-chooser,.single-key-prompt,#settings button,#settings label,#settings select,.key-buttons')].filter(el=>el.clientWidth>0&&el.scrollWidth>el.clientWidth+3).map(el=>[el.id||el.className,el.scrollWidth,el.clientWidth])`);
    assert.deepEqual(bad,[],name+' overflow '+width+' '+JSON.stringify(bad));
    if(width===420||width===1366)await capture(name+'-'+width);
   };
   await click('#choose-peek');await select(']');await click('#peek-Control');await inspect('picking');
   await key('Escape');assert.equal(await caps(),'F8');
   assert.equal(await js('document.activeElement.id'),'record-peek');
   await click('#record-toggle');await send('BracketLeft','[');await inspect('warning');
   const visible=await js('document.querySelector(".key-decisions").getBoundingClientRect().bottom<=document.querySelector("#settings main").getBoundingClientRect().bottom+1');
   assert.equal(visible,true,'Confirm choice must be visible on '+width);
   await key('Escape');assert.equal(await js('document.querySelector("#record-toggle").innerText'),'F9');
  }
  w.setContentSize(940,680);await pause(110);
  await click('#record-peek');await send('Backslash','\\');await click('[data-use=alone]');
  await click('#record-toggle');await send('BracketRight',']',{ctrlKey:true,altKey:true});
  await capture('ready');await click('#save');
  assert.deepEqual(saves.map(v=>v.shortcuts),[{peek:'\\',toggle:'Control+Alt+]'}]);
  console.log('PASS all three plain characters require a choice, modified variants, cancellation, test, and one explicit save');
 }finally{w.destroy();ipcMain.removeHandler('pacer-setup')}
};
