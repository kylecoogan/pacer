'use strict';
// Windows-only smoke runner. Start a fresh, non-interactive Electron for each pass.
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const fs=require('node:fs');
const electron=process.env.PACER_QA_ELECTRON||require('electron');
const env={...process.env,STRIP_APP:path.resolve(process.argv[4]||'build/app')};
delete env.ELECTRON_RUN_AS_NODE;
const mode=process.argv[2]||'all', scale=process.argv[3]||'1';
if(!['all','compact','layout','input','values','details','panels','updates','pipeline'].includes(mode)||!['1','1.25','1.5','2'].includes(scale))throw Error('Usage: node strip-daily-run.cjs [all|layout|input|values|compact|details|panels|updates|pipeline] [1|1.25|1.5|2]');
const output=path.join(__dirname,'../../artifacts/strip');
fs.mkdirSync(output,{recursive:true});
env.STRIP_DAILY_DIR=fs.mkdtempSync(path.join(output,mode+'-'+scale+'-'));
env.STRIP_DAILY_MODE=mode;
const temp=fs.realpathSync.native(require('node:os').tmpdir());
const profile=fs.mkdtempSync(path.join(temp,'strip-daily-profile-'));
const result=spawnSync(electron,['--user-data-dir='+profile,'--force-device-scale-factor='+scale,path.join(__dirname,'strip-daily-electron.cjs')],{cwd:__dirname,env,windowsHide:true,stdio:'inherit',timeout:240000});
console.log('QA output',env.STRIP_DAILY_DIR);
if(result.error)throw result.error;
if(path.dirname(fs.realpathSync.native(profile))===temp&&/^strip-daily-profile-[A-Za-z0-9]{6}$/.test(path.basename(profile))){
  fs.rmSync(profile,{recursive:true,maxRetries:4});
}
process.exitCode=result.status??2;
