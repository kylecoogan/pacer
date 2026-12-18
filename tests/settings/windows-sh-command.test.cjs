'use strict';
// The plain `pacer` command that Windows installs next to pacer.cmd, run from the real Git for Windows sh.
// Every home folder is temporary.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const app=path.resolve(__dirname,'../../build/app');
const {linker}=require(path.join(app,'agents/agent-links.cjs'));
const {installCommand}=require(path.join(app,'team/team.cjs'));
const windows=process.platform==='win32';
const gitFolders=[process.env.ProgramFiles,process.env.ProgramW6432,process.env['ProgramFiles(x86)'],
 process.env.LOCALAPPDATA&&path.join(process.env.LOCALAPPDATA,'Programs')].filter(Boolean);
const sh=windows?gitFolders.map(dir=>path.join(dir,'Git','bin','sh.exe')).find(file=>fs.existsSync(file)):undefined;
const skip=!windows?'Only Windows installs both commands.':false;
const missingSh='Git for Windows sh.exe was not found in the standard install folders.';
// On CI a missing sh fails these tests, so a passing run always covered them.
const skipSh=skip||(sh||process.env.CI?false:missingSh);

function setup(t,options={}){
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer sh ó 日本 '));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 fs.mkdirSync(path.join(home,'.claude'));
 const all={home,node:process.execPath,cli:path.join(app,'agents','agent-cli.cjs'),...options};
 const folder=path.join(home,'.local','bin'),shell=path.join(folder,'pacer'),cmd=path.join(folder,'pacer.cmd');
 // Run a program with this home, and with its command folder first on PATH.
 const run=(exe,args,{env={},input=''}={})=>{
  const replaced=new Set(['PATH',...Object.keys(env).map(name=>name.toUpperCase())]);
  const inherited=Object.fromEntries(Object.entries(process.env).filter(([name])=>!replaced.has(name.toUpperCase())));
  const r=spawnSync(exe,args,{cwd:home,encoding:'utf8',input,timeout:60000,windowsHide:true,env:{...inherited,
   PATH:folder+path.delimiter+process.env.PATH,HOME:home,USERPROFILE:home,PACER_STATUS_FILE:path.join(home,'nothing.json'),...env}});
  assert.equal(r.error,undefined);
  return r;
 };
 // The script comes from a file, so its quoting reaches sh exactly as written.
 const inSh=(script,more)=>{
  assert.ok(sh,missingSh+' Install Git for Windows on this CI machine.');
  fs.writeFileSync(path.join(home,'script.sh'),script+'\n');
  return run(sh,['script.sh'],more);
 };
 return {home,options:all,links:linker(all),folder,shell,cmd,run,inSh,manifestFile:path.join(home,'.pacer','links.local.json')};
}
// A stand-in app whose command reports what it received.
function echoApp(t){
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer echo app '));
 t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
 for(const part of ['agents','team'])fs.cpSync(path.join(app,part),path.join(folder,part),{recursive:true});
 const cli=path.join(folder,'agents','agent-cli.cjs');
 fs.writeFileSync(cli,'console.log(JSON.stringify({args:process.argv.slice(2),node:process.execPath,locale:[process.env.LC_ALL??null,process.env.LANG??null],input:require("node:fs").readFileSync(0,"utf8")}));\n'+
  'console.error("to stderr");process.exitCode=7;\n');
 return cli;
}

test('team mode installs a pacer command that sh runs by its plain name',{skip:skipSh},t=>{
 const {home,options,shell,cmd,inSh}=setup(t);
 installCommand({...options,enabled:true});
 assert.ok(fs.existsSync(cmd));
 const found=inSh('command -v pacer');
 assert.equal(found.status,0,'sh finds pacer');assert.match(found.stdout,/\/\.local\/bin\/pacer\n$/);
 const help=inSh('pacer --help');
 assert.equal(help.status,0,help.stderr);assert.match(help.stdout,/pacer plan/);
 const plan=inSh('pacer plan --json --mode autonomous --locked --provider Claude');
 assert.equal(plan.status,3,plan.stderr);assert.equal(JSON.parse(plan.stdout).action,'verify');
 const off=inSh('pacer team --json');
 assert.equal(off.status,4);assert.equal(off.stdout,'');assert.match(off.stderr,/Team mode is off/);
 assert.equal(fs.readFileSync(shell,'utf8').includes('\r'),false);
 installCommand({...options,enabled:false});
 assert.equal(fs.existsSync(shell),false);assert.equal(fs.existsSync(cmd),false);
 assert.deepEqual(fs.readdirSync(path.join(home,'.pacer','cli')),[]);
});

test('sh passes arguments, input, output and the exit code through unchanged',{skip:skipSh},t=>{
 const {links,inSh}=setup(t,{cli:echoApp(t)});
 links.configure([],false);
 const r=inSh(`pacer 'two words' 'say "hi"' "it's" 'Zoë 日本' '' '%PATH%' '!x!' 'a&b|c^d' 'C:\\dir\\' '*' '/c/plan' --path=/usr/bin '$HOME' '\\"'`,{input:'typed in\n'});
 assert.equal(r.status,7,r.stderr);assert.equal(r.stderr,'to stderr\n');
 const got=JSON.parse(r.stdout);
 assert.deepEqual(got.args,['two words','say "hi"',"it's",'Zoë 日本','','%PATH%','!x!','a&b|c^d','C:\\dir\\','*','/c/plan','--path=/usr/bin','$HOME','\\"']);
 assert.equal(got.input,'typed in\n');
 // By full path, in both spellings, and from its own folder.
 assert.deepEqual(JSON.parse(inSh('"$HOME/.local/bin/pacer" a').stdout).args,['a']);
 assert.deepEqual(JSON.parse(inSh('sh "$(cygpath -w "$HOME/.local/bin/pacer")" b').stdout).args,['b']);
 assert.deepEqual(JSON.parse(inSh('cd "$HOME/.local/bin" && ./pacer c && exit; sh pacer d >/dev/null; test $? = 7 || exit 1').stdout).args,['c']);
});

test('sh finds the command in a non-ASCII home under any locale, and leaves the locale as it was',{skip:skipSh},t=>{
 const {links,inSh}=setup(t,{cli:echoApp(t)});
 links.configure([],false);
 for(const [script,locale] of [['export LC_ALL=C',['C',null]],['export LC_ALL=POSIX',['POSIX',null]],['export LANG=C',[null,'C']],['export LC_ALL=C.UTF-8',['C.UTF-8',null]]]){
  const r=inSh('unset LC_ALL LANG LC_CTYPE; '+script+'; pacer "two words"');
  assert.equal(r.status,7,script+': '+r.stderr);
  const got=JSON.parse(r.stdout);
  assert.deepEqual(got.args,['two words']);assert.deepEqual(got.locale,locale);
 }
});

test('sh uses the installed Node if present, else the bundled one, as pacer.cmd does',{skip:skipSh},t=>{
 const cli=echoApp(t),runtime=path.join(path.dirname(path.dirname(cli)),'Laufzeit runtime'),bundled=path.join(runtime,'node.exe');
 fs.mkdirSync(runtime);fs.copyFileSync(process.execPath,bundled);
 const {home,links,cmd,run,inSh}=setup(t,{cli,node:bundled});
 links.configure([],false);
 const programs=path.join(home,'Programme ó'),system=path.join(programs,'nodejs','node.exe');
 const env={ProgramFiles:programs,ProgramW6432:programs};
 const both=()=>[inSh('pacer',{env}),run('cmd.exe',['/d','/c','call',cmd],{env})].map(r=>{
  assert.equal(r.status,7,r.stderr);return fs.realpathSync.native(JSON.parse(r.stdout).node)});
 assert.deepEqual(both(),Array(2).fill(fs.realpathSync.native(bundled)));
 fs.mkdirSync(path.dirname(system),{recursive:true});fs.copyFileSync(process.execPath,system);
 assert.deepEqual(both(),Array(2).fill(fs.realpathSync.native(system)));
});

test('PowerShell and cmd still resolve pacer to pacer.cmd',{skip},t=>{
 const {links,shell,cmd,run}=setup(t,{cli:echoApp(t)});
 links.configure([],false);
 assert.ok(fs.existsSync(shell));
 const same=(a,b)=>assert.equal(fs.realpathSync.native(a).toLowerCase(),fs.realpathSync.native(b).toLowerCase());
 const env={PACER_FOUND:path.join(path.dirname(cmd),'found.txt')};
 const ps=run('powershell.exe',['-NoProfile','-NonInteractive','-Command',
  '[IO.File]::WriteAllText($env:PACER_FOUND,(Get-Command pacer).Source); pacer "two words"; exit $LASTEXITCODE'],{env});
 assert.equal(ps.status,7,ps.stderr);assert.deepEqual(JSON.parse(ps.stdout).args,['two words']);
 same(fs.readFileSync(env.PACER_FOUND,'utf8'),cmd);
 const prompt=run('cmd.exe',['/d','/c','pacer','two words']);
 assert.equal(prompt.status,7,prompt.stderr);assert.deepEqual(JSON.parse(prompt.stdout).args,['two words']);
});

test('disconnect run from sh removes both commands, or keeps both for team mode',{skip:skipSh},t=>{
 const {links,shell,cmd,inSh}=setup(t);
 links.configure(['claude'],true);
 let r=inSh('pacer agents disconnect');
 assert.equal(r.status,0,r.stderr);assert.equal(r.stderr,'');assert.equal(JSON.parse(r.stdout).installed,false);
 assert.equal(fs.existsSync(shell),false);assert.equal(fs.existsSync(cmd),false);
 links.team(true);links.configure(['claude'],true);
 r=inSh('pacer agents disconnect');
 assert.equal(r.status,0,r.stderr);assert.equal(r.stderr,'');
 assert.ok(fs.existsSync(shell)&&fs.existsSync(cmd));
 assert.equal(inSh('pacer --help').status,0);
 links.team(false);
 assert.equal(fs.existsSync(shell),false);assert.equal(fs.existsSync(cmd),false);
});

test('an install from before the sh command gains it at the next install',{skip},t=>{
 const {links,shell,cmd,manifestFile}=setup(t);
 links.configure([],false);
 // Return to what an earlier version left: no pacer file and no record of one.
 const {shell:recorded,...earlier}=JSON.parse(fs.readFileSync(manifestFile,'utf8'));
 assert.match(recorded,/^[0-9a-f]{64}$/);
 fs.rmSync(shell);fs.writeFileSync(manifestFile,JSON.stringify(earlier));
 links.configure([],false);
 assert.match(fs.readFileSync(shell,'utf8'),/^#!\/bin\/sh\n/);
 links.disconnect();
 assert.equal(fs.existsSync(shell),false);assert.equal(fs.existsSync(cmd),false);
});

test('after an earlier version dropped its record, the sh command Pacer wrote is still updated and removed',{skip},t=>{
 const {links,shell,cmd,manifestFile}=setup(t);
 const recorded=()=>JSON.parse(fs.readFileSync(manifestFile,'utf8')).shell;
 links.configure([],false);
 const digest=recorded(),script=fs.readFileSync(shell,'utf8');
 const downgrade=()=>{const {shell:dropped,...rest}=JSON.parse(fs.readFileSync(manifestFile,'utf8'));fs.writeFileSync(manifestFile,JSON.stringify(rest))};
 // The earlier version rewrote the manifest without the sh command.
 downgrade();links.configure([],false);
 assert.equal(recorded(),digest,'the next install records it again');
 downgrade();links.disconnect();
 assert.equal(fs.existsSync(shell),false);assert.equal(fs.existsSync(cmd),false);
 // The earlier version disconnected: it removed pacer.cmd and the manifest and left the sh command.
 fs.writeFileSync(shell,script);
 links.configure([],false);
 assert.equal(recorded(),digest);
 links.disconnect();
 assert.equal(fs.existsSync(shell),false);
});

test('a pacer file that Pacer did not write, or that was edited, stays while pacer.cmd is installed',{skip},t=>{
 for(const content of ['#!/bin/sh\necho mine\n',Buffer.from([0x4d,0x5a,0,0xff,0xfe]),null]){
  const {links,folder,shell,cmd}=setup(t);
  fs.mkdirSync(folder,{recursive:true});
  if(content===null)fs.mkdirSync(shell);else fs.writeFileSync(shell,content);
  const intact=()=>content===null?assert.ok(fs.statSync(shell).isDirectory()):assert.deepEqual(fs.readFileSync(shell),Buffer.from(content));
  links.configure(['claude'],true);intact();
  assert.ok(fs.existsSync(cmd));assert.deepEqual(links.status().connected,['claude']);
  links.configure(['claude'],true);intact();
  links.disconnect();intact();
  assert.equal(fs.existsSync(cmd),false);
 }
 const {links,shell,cmd}=setup(t);
 links.configure([],false);
 const ours=fs.readFileSync(shell,'utf8'),edited=ours+'# my note\n';
 fs.writeFileSync(shell,edited);
 links.configure([],false);assert.equal(fs.readFileSync(shell,'utf8'),edited);
 // Undoing the edit makes the file Pacer's own again.
 fs.writeFileSync(shell,ours);
 links.disconnect();
 assert.equal(fs.existsSync(shell),false);assert.equal(fs.existsSync(cmd),false);
 links.configure([],false);fs.writeFileSync(shell,edited);links.disconnect();
 assert.equal(fs.readFileSync(shell,'utf8'),edited);assert.equal(fs.existsSync(cmd),false);
});

test('a failed install or save leaves neither command behind',{skip},t=>{
 const {home,options,links,shell,cmd}=setup(t);
 for(const name of ['pacer','settings.json']){
  const io=Object.create(fs);let failed=false;
  io.renameSync=(a,b)=>{if(!failed&&path.basename(b)===name){failed=true;throw Error('locked')}fs.renameSync(a,b)};
  assert.throws(()=>linker({...options,io}).configure(['claude'],true),/locked/);
  assert.equal(failed,true);
  assert.equal(fs.existsSync(shell),false);assert.equal(fs.existsSync(cmd),false);
  assert.equal(fs.existsSync(path.join(home,'.claude','CLAUDE.md')),false);
 }
 const undo=links.configure(['claude'],true);
 assert.ok(fs.existsSync(shell));
 undo();
 assert.equal(fs.existsSync(shell),false);assert.equal(fs.existsSync(cmd),false);
});
