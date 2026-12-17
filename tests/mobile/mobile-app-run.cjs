'use strict';
// Complete app in a disposable workspace, using the installed Tailscale CLI
// and official Electron runtime. No provider data, real pairing or profiles.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const assert=require('node:assert/strict');
const root=path.resolve(process.argv[2]||'build/app'),temp=fs.realpathSync.native(os.tmpdir());
const electron=process.env.PACER_QA_ELECTRON||require('electron');
const work=fs.mkdtempSync(path.join(temp,'Pacer-share-proof-'));
const list=require('../../tools/runtime.cjs').windows;
const env={...process.env,HOME:work,USERPROFILE:work,PACER_PROOF:work};
delete env.ELECTRON_RUN_AS_NODE;
const data=path.join(work,'preview-data'),placement=path.join(data,'placement.json');
try{
 for(const file of list){
  const dest=path.resolve(work,file);
  assert.ok(dest.startsWith(work+path.sep));fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.copyFileSync(path.join(root,file),dest);
 }
 fs.copyFileSync(path.join(__dirname,'mobile-app-electron.cjs'),path.join(work,'mobile-app-electron.cjs'));
 fs.mkdirSync(data);
 const setup=require('../../build/app/settings/setup.cjs');
 setup.save(path.join(data,'setup.json'),{...setup.defaults(),providers:['Codex','Claude']});
 fs.writeFileSync(placement,JSON.stringify({fullscreen:{active:false,theme:'dark'}}));
 for(const phase of ['pair','restore']){
  const r=spawnSync(electron,[path.join(work,'mobile-app-electron.cjs')],{
   env:{...env,PACER_PROOF_PHASE:phase},stdio:'inherit',windowsHide:true,timeout:80000
  });
  if(r.error)throw r.error;
  assert.equal(r.status,0,'Failed app check '+phase);
  assert.ok(fs.existsSync(path.join(work,phase+'-passed')),'Missing proof marker '+phase);
  const saved=JSON.parse(fs.readFileSync(placement,'utf8'));
  assert.equal(saved.mobile.enabled,phase==='pair');
  if(phase==='pair')assert.equal(saved.mobile.transport,'tailscale');
 }
 console.log('PASS persisted simultaneous mobile sharing, automatic start and explicit stop');
}finally{
 if(path.dirname(fs.realpathSync.native(work))===temp&&/^Pacer-share-proof-[A-Za-z0-9]{6}$/.test(path.basename(work)))fs.rmSync(work,{recursive:true,force:true,maxRetries:5});
}
