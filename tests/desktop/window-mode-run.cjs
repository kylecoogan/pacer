'use strict';
// Runs the built app itself in window mode. Each run uses a temporary home, profile and app copy with
// made-up readings. It registers no shortcut, opens no port and reads no installed Pacer or account.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
const [scale='1',only='all']=process.argv.slice(2);
if(!['1','1.25','1.5','2'].includes(scale)||!['all','modes','switching','layout'].includes(only))throw Error('Use node window-mode-run.cjs [1|1.25|1.5|2] [all|modes|switching|layout]');
const repo=path.resolve(__dirname,'../..'),out=path.join(repo,'artifacts/desktop','window-'+scale);
fs.mkdirSync(out,{recursive:true});
const temp=fs.realpathSync.native(os.tmpdir()),base=fs.mkdtempSync(path.join(temp,'Pacer-window-')),home=path.join(base,'home'),app=path.join(base,'install','app');
const profile={APPDATA:path.join(home,'AppData/Roaming'),LOCALAPPDATA:path.join(home,'AppData/Local')};
for(const dir of Object.values(profile))fs.mkdirSync(dir,{recursive:true});
fs.cpSync(path.join(repo,'build/app'),app,{recursive:true,filter:file=>path.basename(file)!=='preview-data'});
const env={...process.env,HOME:home,USERPROFILE:home,...profile,PACER_PROOF:app,QA_APP:app,QA_OUT:out};
for(const key of ['ELECTRON_RUN_AS_NODE','CLAUDE_CONFIG_DIR','CODEX_HOME'])delete env[key];
try{
 // The second phase is a real restart of the same profile.
 for(const phase of {all:['modes','restart','switching','layout'],modes:['modes','restart']}[only]||[only]){
  const done=path.join(base,phase+'.txt');
  const child=spawnSync(require('electron'),['--force-device-scale-factor='+scale,path.join(__dirname,'window-mode-electron.cjs')],{env:{...env,QA_PHASE:phase,QA_DONE:done},stdio:'inherit',timeout:300000});
  if(child.error)throw child.error;
  if(child.status!==0||!fs.existsSync(done))throw Error('Window mode check failed: '+phase);
 }
}finally{
 if(path.dirname(base)===temp&&/^Pacer-window-\w{6}$/.test(path.basename(base)))fs.rmSync(base,{recursive:true,force:true,maxRetries:8,retryDelay:250});
}
