'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');

function compile(output, source, options = []) {
  const compiler = path.join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  execFileSync(compiler,['/nologo','/optimize+','/out:'+output,...options,source],{windowsHide:true,stdio:'inherit'});
}

const common = ['server.cjs','active-time.js','pacing.js','pace-display.js','budget-display.js','index.html','style.css','app.js'];
const providers = {
  Codex: {host:'TrayHost.cs',exe:'CodexPace.exe',files:['collector.cjs','codex-runtime.cjs','alerts.cjs']},
  Claude: {host:'ClaudeTrayHost.cs',exe:'ClaudePacer-v0.3.exe',files:['source.cjs','runtime.cjs','source-reader.cjs','callback.cjs','terminal.cjs','refresh-guard.cjs']}
};

function replaceOnce(text, before, after) {
  if(text.split(before).length!==2) throw Error('Tray host changed. Review launch code before rebuilding: '+before);
  return text.replace(before,()=>after);
}

function adaptTray(text, provider) {
  text = replaceOnce(text,'Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"nodejs","node.exe")',
    'Path.GetFullPath(Path.Combine(root,"..","runtime","node.exe"))');
  // Only a started, still-running child can receive our shutdown request.
  // Dispose must not mask the launch error with "No process is associated".
  text = replaceOnce(text,'server.Start();server.BeginOutputReadLine();',
    'try{server.Start();}catch{server.Dispose();server=null;throw;}server.BeginOutputReadLine();');
  text = replaceOnce(text,'if(server!=null){try{Request("quit",true);}',
    'if(server!=null&&!server.HasExited){try{Request("quit",true);}');
  if(provider==='Claude') return replaceOnce(text,'server=new Process{StartInfo=launch};',
    'launch.EnvironmentVariables["CLAUDE_PACER_PORT"]="4318";server=new Process{StartInfo=launch};');
  // Pacer will not launch a second tray. Release a dead child on the next tick
  // so the existing bounded recovery can run. Leave a paused tray paused.
  text = replaceOnce(text,'timer.Tick+=delegate {Update("heartbeat");};',
    'timer.Tick+=delegate {if(server!=null&&server.HasExited){if(!paused)Quit();return;}Update("heartbeat");};');
  text = replaceOnce(text,'if(!Directory.Exists(bin))return Path.Combine(bin,"codex.exe");','');
  text = replaceOnce(text,'foreach(string directory in Directory.GetDirectories(bin))','if(Directory.Exists(bin))foreach(string directory in Directory.GetDirectories(bin))');
  text = replaceOnce(text,'return latest??Path.Combine(bin,"codex.exe");',String.raw`
  if(latest!=null)return latest;
  string direct=Path.Combine(bin,"codex.exe");
  if(File.Exists(direct))return direct;
  return FindStandalone(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
    Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),Environment.GetEnvironmentVariable("PATH"))??direct;
 }
 static string FindStandalone(string home,string roaming,string searchPath){
  string local=Path.Combine(home,".local","bin","codex.exe");
  if(File.Exists(local))return local;
  string npm=Path.Combine(roaming,"npm");
  foreach(string prefix in (npm+";"+searchPath).Split(';')){
    string dir=prefix.Trim().Trim('"');
    if(!System.Text.RegularExpressions.Regex.IsMatch(dir,@"^[A-Za-z]:[\\/]")||dir.IndexOfAny(Path.GetInvalidPathChars())>=0)continue;
    string native=Path.Combine(dir,"codex.exe");
    if(File.Exists(native))return native;
    foreach(string parent in new[]{"node_modules/@openai/codex/node_modules","node_modules"})
      foreach(string folder in new[]{"bin","codex"}){
        string file=Path.Combine(dir,parent,"@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc",folder,"codex.exe");
        if(File.Exists(file))return Path.GetFullPath(file);
      }
  }
  return null;`);
  return replaceOnce(text,'if(!File.Exists(codex))','if(!Path.IsPathRooted(codex)||!String.Equals(Path.GetFileName(codex),"codex.exe",StringComparison.OrdinalIgnoreCase)||!File.Exists(codex))');
}

function stage(release) {
  if(process.platform!=='win32'||process.arch!=='x64'||process.version!=='v24.19.0')
    throw Error('Use Windows x64 Node v24.19.0 to match the audited license.');
  const license = path.join(root,'platform/windows','LICENSE-'+process.version);
  if(createHash('sha256').update(fs.readFileSync(license)).digest('hex')!=='148eacf7863ef4329224a29398623077200a27194aa075569faf4a0a85566ca5')
    throw Error('Restore the official Node v24.19.0 LICENSE before packaging.');
  const source = process.env.PACER_COLLECTOR_SOURCE || path.join(root,'collectors/windows');
  const target = path.join(release,'collectors');
  if(fs.existsSync(target)) throw Error('collectors already exists. Build into a clean release.');
  const temp = fs.mkdtempSync(path.join(release,'.stage-'));
  try {
    const output = path.join(temp,'collectors');
    fs.mkdirSync(path.join(output,'runtime'),{recursive:true});
    fs.copyFileSync(process.execPath,path.join(output,'runtime/node.exe'));
    fs.copyFileSync(license,path.join(output,'runtime/LICENSE'));
    for(const [name,{host,exe,files}] of Object.entries(providers)){
      const from = name==='Claude'?path.join(source,'claude-pacer'):source;
      const to = path.join(output,name);
      fs.mkdirSync(to);
      for(const file of [...common,...files]){
        const input = name==='Claude' && file==='runtime.cjs'
          ? path.join(root,'collectors/windows/claude-pacer/runtime.cjs') : path.join(from,file);
        fs.copyFileSync(input,path.join(to,file));
      }
      if(name==='Codex'){
        const collector=path.join(to,'collector.cjs');
        const original=fs.readFileSync(collector,'utf8');
        const block=original.match(/function sanitizeResult\(result\)\{[\s\S]*?(?=class Collector\{)/)?.[0];
        if(!block)throw Error('Review Codex collector boundaries before staging the shared quota sanitizer.');
        const shared=fs.readFileSync(path.join(root,'collectors/mac/mac-collector-sanitize.cjs'),'utf8').split('module.exports=sanitizeResult;')[0];
        fs.writeFileSync(collector,replaceOnce(original,block,shared+'\n'));
      }
      fs.writeFileSync(path.join(to,'package.json'),'{"type":"commonjs"}\n');
      const adapted = path.join(temp,host);
      fs.writeFileSync(adapted,'\ufeff'+adaptTray(fs.readFileSync(path.join(from,host),'utf8').replace(/^\ufeff/,''),name));
      compile(path.join(to,exe),adapted,['/target:winexe','/win32manifest:'+path.join(from,'app.manifest'),'/reference:System.Windows.Forms.dll,System.Drawing.dll,System.Web.Extensions.dll']);
      if(name==='Claude') compile(path.join(to,'PtyHost.exe'),path.join(from,'PtyHost.cs'));
    }
    fs.renameSync(output,target);
  } finally { fs.rmSync(temp,{recursive:true,force:true}); }
  console.log(target);
}
if(require.main===module) stage(path.resolve(process.argv[2]));
module.exports = {compile,providers,common};
