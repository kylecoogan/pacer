'use strict';
// Presentation studies use the real first-launch UI, shipped preloads, same
// keyboard assignments and identical theme. No user configuration is loaded.
const path=require('node:path'),fs=require('node:fs');
const {app,BrowserWindow,ipcMain}=require('electron');
const out=process.env.QA_DIR;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const cases={rows:'',
 split:`
 #settings main:has(.key-row){display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);grid-template-rows:auto 1fr;column-gap:30px;align-content:start}
 #settings .setup-heading{grid-column:1/-1}
 #settings main .test-keys{margin-top:0;display:grid;align-content:start;gap:16px;justify-items:center}
 .key-demo{display:grid;text-align:center;justify-items:center;gap:14px}
 .test-keys>button{margin:0}.test-keys .caps{justify-content:center}
 .sample-desktop{width:300px;max-width:100%}
 .key-row{display:grid;grid-template-columns:auto 1fr;gap:11px;padding-block:19px}
 .key-buttons{grid-column:2;margin:0}
 .key-row .intro{max-width:335px}
 .key-row .key-glyph{align-self:start}
 `,
 paired:`
 #settings main .shortcut-list{display:grid;grid-template-columns:1fr 1fr;gap:14px 27px}
 .key-row{display:grid;grid-template-columns:42px 1fr;gap:12px 16px;border:0;padding-block:0}
 .key-row+.key-row{border:0}
 .key-row h2{margin:0}.key-row .intro{min-height:2.85em}
 .key-glyph{align-self:start}
 .key-buttons{grid-column:2;margin-left:0}
 #key-message{grid-column:1/-1}
 .sample-desktop{width:260px}.test-keys{gap:20px}.key-demo{gap:24px}
 `};
app.whenReady().then(async()=>{
 const w=new BrowserWindow({show:false,frame:false,width:940,height:680,webPreferences:{sandbox:true,contextIsolation:true,
  nodeIntegration:false,preload:path.join(process.env.QA_ROOT,'setup-preload.cjs'),backgroundThrottling:false}});
 const wc=w.webContents;
 const defaults=require('../../build/app/settings/setup.cjs').load(path.join(out,'absent'));
 ipcMain.handle('pacer-setup',(_e,name)=>name==='init'?{...defaults,theme:'dark',page:'shortcuts',platform:'win32',
  shortcuts:{peek:'Control+Alt+P',toggle:'F9'},agentInfo:{detected:[]}}:'missing');
 await w.loadFile(path.join(process.env.QA_ROOT,'setup.html'));await pause(260);
 await wc.executeJavaScript('document.getElementById("try-keys").click()');
 await pause(80);
 await wc.executeJavaScript('window.dispatchEvent(new KeyboardEvent("keydown",{key:"p",code:"KeyP",ctrlKey:true,altKey:true}))');
 for(const [name,rule] of Object.entries(cases)){
  const key=rule?await wc.insertCSS(rule.replace(/([^;{}]+:[^;{}]+)(?=;|})/g, '$1 !important')):null;
  for(const [width,height] of [[940,680],[825,590]]){
   w.setContentSize(width+1,height);await pause(70);w.setContentSize(width,height);await pause(280);
   console.log(name,width,await wc.executeJavaScript(`(()=>{const m=document.querySelector('main');return {state:m.querySelector('[data-try]').dataset.try,scroll:m.scrollHeight-m.clientHeight,overflow:m.scrollWidth-m.clientWidth,buttonBottom:document.getElementById('try-keys').getBoundingClientRect().bottom}})()`));
   fs.writeFileSync(path.join(out,name+'-'+width+'.png'),(await wc.capturePage()).toPNG());
  }
  if(key)await wc.removeInsertedCSS(key);
 }
 fs.writeFileSync(process.env.QA_RESULT,'passed');app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
