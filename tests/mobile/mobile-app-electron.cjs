'use strict';
const {app,BrowserWindow}=require('electron'),path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const phase=process.env.PACER_PROOF_PHASE;
assert.equal(__dirname,process.env.PACER_PROOF);
assert.equal(app.isPackaged,false);
const data=path.join(__dirname,'preview-data');
let reads=0;
require('./providers/local-status.cjs').read=async()=>{reads++;return null};
const windows=()=>BrowserWindow.getAllWindows();
const page=file=>windows().find(w=>w.webContents.getURL().endsWith('/'+file));
async function until(run,why,limit=15000){
 for(let n=0;n<limit;n+=100){const r=await run();if(r)return r;await wait(100)}
 throw Error(why);
}
try{require('./main.cjs')}catch(e){console.error(e.code,e.message.split('\n')[0]);app.exit(1)}
app.whenReady().then(async()=>{
 assert.equal(app.getPath('userData'),data);
 const strip=await until(()=>page('index.html'),'No desktop strip');
 const call=(win,code)=>win.webContents.executeJavaScript(code);
 await until(()=>call(strip,'!!window.pacerStrip'),'Strip not ready');
 await call(strip,'window.pacerStrip.action("phone")');
 const manager=await until(()=>page('phone.html'),'No mobile manager');
 const js=code=>call(manager,code);
 await until(()=>js('!!window.pacerStrip'),'No manager preload');
 if(phase==='pair'){
  await until(()=>js('!!document.querySelector("#use-tailscale")'),'Tailscale option absent',2600);
  await js('document.querySelector("#use-tailscale").click();document.querySelector("#start").click()');
 }
 await until(()=>js('window.pacerStrip.phoneState().then(s=>s.active&&s.transport==="tailscale")'),'Private sharing did not start');
 assert.ok(!strip.isDestroyed(),'Starting sharing destroyed desktop');
 if(phase==='pair'){
  await until(()=>js('document.querySelector("#qr")?.naturalWidth>0'),'No QR');
  const link=await js('window.pacerStrip.phoneState().then(s=>s.url)');
  const handset=new BrowserWindow({width:390,height:810,frame:false,show:false,webPreferences:{nodeIntegration:false,sandbox:true,contextIsolation:true,backgroundThrottling:false}});
  await handset.loadURL(link);
  await call(handset,'Object.defineProperty(document,"hidden",{configurable:true,get:()=>false});document.dispatchEvent(new Event("visibilitychange"));true');
  await until(()=>call(handset,'location.hash===""&&!!document.querySelector("[data-provider]")'),'Paired browser did not load data');
  await until(()=>js('window.pacerStrip.phoneState().then(s=>s.connected&&s.devices.length===1)'),'Manager did not see the paired device');
  assert.ok(!strip.isDestroyed());
  strip.hide();
  const before=reads;
  await until(()=>reads>before,'Hidden desktop missed 15s source read',20500);
  console.log('PASS desktop remains loaded, real Tailscale-only pairing, hidden desktop reads');
  handset.destroy();
 }else{
  const state=await js('window.pacerStrip.phoneState().then(s=>({hasQR:!!s.qr,count:s.devices.length}))');
  assert.deepEqual(state,{hasQR:false,count:1});
  const origin=await js('window.pacerStrip.phoneState().then(s=>s.origin)');
  const handset=new BrowserWindow({show:false,webPreferences:{nodeIntegration:false,sandbox:true,contextIsolation:true,backgroundThrottling:false}});
  await handset.loadURL(origin);
  await call(handset,'Object.defineProperty(document,"hidden",{configurable:true,get:()=>false});document.dispatchEvent(new Event("visibilitychange"));true');
  await until(()=>js('window.pacerStrip.phoneState().then(s=>s.connected)'),'Handset did not reconnect after restart');
  await js('document.getElementById("stop").click()');
  await until(()=>js('window.pacerStrip.phoneState().then(s=>!s.active&&!s.stopping&&s.devices.length===1)'),'Stopped mobile state did not preserve devices');
  assert.ok(!strip.isDestroyed());
  handset.destroy();
  console.log('PASS real private route resumed, remembered browser and retained pairing on stop');
 }
 fs.writeFileSync(path.join(__dirname,phase+'-passed'),'ok');
 app.quit();
}).catch(e=>{console.error('Mobile acceptance failed',e.code||String(e.message).replace(/https?:\S+/g,'[private]'),e.stack?.split('\n').find(l=>l.includes('mobile-app-electron.cjs:')));app.quit();process.exitCode=1});
