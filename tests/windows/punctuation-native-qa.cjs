'use strict';
// Windows check of the real press and release path for \ [ and ].
// Run with: node punctuation-native-qa.cjs
// Uses a disposable Electron profile and no Pacer settings, process or account.
// The test window takes focus for a few seconds. Leave the keyboard alone.
const path=require('node:path'),fs=require('node:fs'),os=require('node:os'),assert=require('node:assert/strict');
const {execFile,spawnSync}=require('node:child_process');
const sender=path.join(__dirname,'../../build/test-helpers/PunctuationKeysTest.exe');
if(!process.versions.electron){
 require('../../platform/windows/build-native.cjs').build(path.dirname(sender),{testOnly:true});

 const electron=process.env.PACER_QA_ELECTRON||require('electron');
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer-punctuation-')),proof=path.join(profile,'completed.txt');
 const env={...process.env,QA_RESULT:proof};delete env.ELECTRON_RUN_AS_NODE;
 try{
  const child=spawnSync(electron,['--user-data-dir='+profile,__filename],{env,windowsHide:true,stdio:'inherit',timeout:90000});
  const free=spawnSync(sender,['free'],{encoding:'utf8',windowsHide:true});
  console.log(free.status===0?'PASS every test chord is free after exit':'FAIL '+free.stderr.trim());
  if(child.error)throw child.error;
  process.exitCode=child.status===0&&fs.existsSync(proof)&&free.status===0?0:1;
 }finally{fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200})}
}else{
 const {app,BrowserWindow,globalShortcut}=require('electron');
 const {controller,fromKey}=require('../../build/app/settings/shortcuts.cjs'),{watch}=require('../../build/app/settings/shortcut-native.cjs');
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 const chords=[['',0],['Control+',2],['Alt+',1],['Control+Alt+',3]];
 const keys=[['\\',220,'|'],['[',219,'{'],[']',221,'}']];
 const send=(mode,vk,modifiers,ms)=>new Promise((resolve,reject)=>execFile(sender,[mode,process.pid,vk,modifiers,ms].map(String),
  {windowsHide:true,timeout:6000},(err,out,stderr)=>err?reject(Error(stderr.trim()||err.message)):resolve(out.trim())));
 let action,win;
 const events=[],errors=[];
 const mark=name=>()=>events.push({name,at:Date.now()});
 app.on('window-all-closed',()=>{});
 app.whenReady().then(async()=>{
  win=new BrowserWindow({width:360,height:160,alwaysOnTop:true,title:'Pacer shortcut test'});win.removeMenu();
  await win.loadURL('data:text/html,<title>Pacer shortcut test</title><p>Testing keys. Closes by itself.');
  await win.webContents.executeJavaScript(`window.got=[];addEventListener('keydown',e=>{e.preventDefault();
   if(!['Control','Alt','Shift'].includes(e.key))got.push({code:e.code,key:e.key,ctrlKey:e.ctrlKey,altKey:e.altKey,shiftKey:e.shiftKey,metaKey:e.metaKey,graph:e.getModifierState('AltGraph')})});0`);
  const received=()=>win.webContents.executeJavaScript('got.splice(0)');
  win.show();app.focus({steal:true});win.focus();await wait(400);
  action=controller({os:globalShortcut,watch,show:mark('show'),hide:mark('hide'),toggle:mark('toggle'),onError:e=>errors.push(e)});
  for(const [key,vk,shifted] of keys)for(const [prefix,modifiers] of chords){
   const chord=prefix+key;
   // The real key event must record as the literal value.
   await send('type',vk,modifiers,30);await wait(80);
   const [event,...extra]=await received();
   assert.ok(event,chord+' reached no window');assert.equal(extra.length,0);
   assert.equal(fromKey({...event,getModifierState:()=>event.graph}),chord);
   // Once registered, holding it shows Pacer until the physical release.
   assert.equal(action.available(chord),true);
   action.set({peek:chord,toggle:''});assert.equal(globalShortcut.isRegistered(chord),true);
   events.length=0;
   await send('claimed',vk,modifiers,600);await wait(250);
   assert.deepEqual(events.map(e=>e.name),['show','hide'],chord);
   const held=events[1].at-events[0].at;
   assert.ok(held>=450&&held<=850,chord+' was held for '+held+' ms');
   assert.deepEqual(await received(),[],chord+' leaked into the focused window');
   if(!prefix){
    await send('type',vk,4,30);await wait(80);
    assert.equal((await received())[0]?.key,shifted,'Shift no longer types '+shifted);
    assert.equal(events.length,2);
   }
   // A quick tap and the toggle action also finish cleanly.
   action.set({peek:'',toggle:chord});events.length=0;
   await send('claimed',vk,modifiers,20);await wait(250);
   await send('claimed',vk,modifiers,20);await wait(250);
   assert.deepEqual(events.map(e=>e.name),['toggle','toggle'],chord);
   action.set({});assert.equal(globalShortcut.isRegistered(chord),false);
   assert.deepEqual(errors,[]);await received();
   console.log('PASS '+chord+' records, registers, releases after '+held+' ms, toggles and unregisters'+(prefix?'':'; Shift still types '+shifted));
  }
  fs.writeFileSync(process.env.QA_RESULT,'passed');return 0;
 }).catch(err=>{console.error(err);return 1}).then(code=>{action?.dispose();globalShortcut.unregisterAll();win?.destroy();app.exit(code)});
}
