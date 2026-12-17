'use strict';
const {app,BrowserWindow,globalShortcut,screen,Menu,ipcMain}=require('electron');
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const execFile=require('node:util').promisify(require('node:child_process').execFile);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const root=process.env.QA_ROOT||__dirname;
const fromApp=file=>require(path.join(root,file));
const stroke=async mode=>{
 if(!globalShortcut.isRegistered('F23')||!globalShortcut.isRegistered('F24'))throw Error('The two test shortcuts must be registered before sending test keys.');
 return execFile(path.join(__dirname,'../../build/test-helpers/ShortcutKeysTest.exe'),[mode],{windowsHide:true,timeout:8000});
};
app.on('window-all-closed',()=>{});
let keys,full;
app.whenReady().then(async()=>{
 const prefs={fullscreen:{active:false,theme:'dark'}};
 const values=[fromApp('usage/dashboard-model.cjs').build('Codex',null)];
 const send=()=>full?.broadcast({dashboard:values,now:Date.now()});
 const saves=[];
 let inTest=false,errors=[];
 full=fromApp('desktop/fullscreen-window.cjs')({BrowserWindow,Menu,screen,root,path,fs,data:app.getPath('userData'),prefs,
  iconPath:path.join(root,'pacer-strip.ico'),identity:fromApp('desktop/preview.cjs').identity,compact:()=>({hide(){}}),collapse(){},
  persist:()=>saves.push(JSON.stringify(prefs)),send,poll:async()=>{},retrieveCompact:()=>{},quitting:()=>false});
 ipcMain.on('strip-ready',send);
 keys=fromApp('settings/shortcuts.cjs').controller({os:globalShortcut,watch:fromApp('settings/shortcut-native.cjs').watch,
  show:()=>{full.peek().catch(e=>errors.push(e.message))},hide:()=>full.unpeek(),toggle:()=>{if(full.active)full.exit(false);else full.enter().catch(e=>errors.push(e.message))},
  onError:e=>errors.push(e)});
 keys.set({peek:'F23',toggle:'F24'});
 assert.equal(keys.available('F23'),true);
 async function until(condition,text,ms=2500){
  const t=Date.now();
  while(!condition()){if(Date.now()-t>ms)throw Error(text+' '+errors.join(' '));await wait(25)}
 }
 const tapped=stroke('tap');await tapped;await wait(650);
 assert.equal(full.active,false);assert.equal(full.window?.isVisible(),false);
 const hold=stroke('hold');
 await until(()=>full.window?.isVisible(),'Hold never showed the dashboard',1050);
 assert.ok(full.state().peeking);
 assert.equal(full.window.isFocused(),false);
 assert.deepEqual(full.window.getBounds(),screen.getDisplayMatching(full.window.getBounds()).bounds);
 assert.ok(await full.window.webContents.executeJavaScript('!!document.querySelector("#fullscreen-cards")'));
 const released=await hold;
 assert.equal(released.stdout.trim(),'same','Peek changed the foreground window');
 await until(()=>!full.window.isVisible(),'Release did not dismiss the overlay',1000);
 assert.equal(full.state().peeking,false);assert.equal(saves.length,0);
 console.log('PASS native press, fast release, full display size, dashboard displayed, foreground preserved, overlay dismissed and preferences unchanged');
 await stroke('toggle');
 await until(()=>full.active&&full.window.isFullScreen()&&prefs.fullscreen.active,'Toggle did not enter fullscreen');
 await wait(240);
 await stroke('toggle');
 await until(()=>!full.active&&!full.window.isVisible()&&!prefs.fullscreen.active,'Toggle did not close');
 assert.deepEqual(errors,[]);
 keys.dispose();assert.equal(globalShortcut.isRegistered('F23'),false);assert.equal(globalShortcut.isRegistered('F24'),false);
 console.log('PASS native toggle, persistent state, key cleanup');
 fs.writeFileSync(process.env.QA_RESULT,'passed');app.exit(0);
}).catch(err=>{console.error(err);keys?.dispose();full?.release();app.exit(1)});
