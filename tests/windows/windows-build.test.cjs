const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const run = (file, ...args) => require('node:child_process').execFileSync(file, args, {windowsHide:true, stdio:'pipe', encoding:'utf8'});
test('build clean collectors and install only in fixture', t => {
  const temp = fs.mkdtempSync(path.join(fs.realpathSync.native(require('node:os').tmpdir()),'Pacer test '));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true,maxRetries:3}));
  const release = path.join(temp,'Preview');
  fs.mkdirSync(release);
  const build = () => run(process.execPath,'tools/packaging/windows-build.cjs',release);
  build();
  const root = path.join(release,'collectors');
  for(const name of ['Codex/CodexPace.exe','Claude/ClaudePacer-v0.3.exe','Claude/PtyHost.exe']){
    const bytes = fs.readFileSync(path.join(root,name));
    assert.equal(bytes.toString('ascii',0,2),'MZ');
    if(!name.includes('Pty')) assert(bytes.includes(Buffer.from('runtime','utf16le')));
  }
  assert.equal(run(path.join(root,'runtime/node.exe'),'-v').trim(),process.version);
  assert.match(fs.readFileSync(path.join(root,'runtime/LICENSE'),'utf8'),/Copyright Node.js contributors/);
  assert(!fs.readdirSync(root,{recursive:true}).some(f=>/local\.|\.log$|\.cs$/i.test(f)));
  assert.throws(build,/already exists/);
  // Invoke only the pure path lookup. Never enter the tray or run a CLI.
  const lookup = () => run('powershell.exe','-NoProfile','-Command',[
    "$ErrorActionPreference='Stop'",
    "$base='"+temp.replaceAll("'","''")+"'",
    "$dll=[Reflection.Assembly]::Load([IO.File]::ReadAllBytes((Join-Path $base 'Preview/collectors/Codex/CodexPace.exe')))",
    "$method=$dll.GetType('TrayHost').GetMethod('FindStandalone',[Reflection.BindingFlags]'NonPublic,Static')",
    "$method.Invoke($null,[object[]]@($base,$base,$base))"
  ].join(';')).trim();
  fs.writeFileSync(path.join(temp,'codex.cmd'),'fixture only');
  assert.equal(lookup(),'');
  const native = path.join(temp,'npm/node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe');
  fs.mkdirSync(path.dirname(native),{recursive:true});
  fs.writeFileSync(native,'fixture only');
  assert.equal(lookup(),native);
  fs.writeFileSync(path.join(temp,'codex.exe'),'fixture only');
  fs.unlinkSync(native);
  assert.equal(lookup(),path.join(temp,'codex.exe'));
  const installer = () => run(process.execPath,'tools/packaging/windows-build-installer.cjs',release);
  fs.writeFileSync(path.join(release,'PacerPreview.exe'),'fixture only');
  const dirty = path.join(root,'Claude','readings.local.json');
  fs.writeFileSync(dirty,'{}');
  assert.throws(installer,/Unexpected release file/);
  fs.unlinkSync(dirty);
  const app = path.join(release,'resources/app');
  fs.mkdirSync(app,{recursive:true});
  fs.copyFileSync(path.join(__dirname,'../../build/app/package.json'),path.join(app,'package.json'));
  fs.writeFileSync(path.join(app,'board.png'),'private screenshot');
  assert.throws(installer,/Unexpected release file/);
  fs.unlinkSync(path.join(app,'board.png'));
  const manifest = 'resources/app/mobile.webmanifest';
  fs.copyFileSync(path.join(__dirname,'../../build/app/mobile.webmanifest'),path.join(release,manifest));
  // Only the exact app path is approved, not the extension or the file name.
  for(const relative of ['resources/app/other.webmanifest','resources/app/desktop-ui/mobile.webmanifest','mobile.webmanifest']){
    const file = path.join(release,relative);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.copyFileSync(path.join(__dirname,'../../build/app/mobile.webmanifest'),file);
    assert.throws(installer,error=>error.status===1 && error.stderr.includes('Unexpected release file: '+relative+'.'),relative);
    assert(!fs.existsSync(release+'-Setup.exe'));
    fs.unlinkSync(file);
  }
  const digest = file=>require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  fs.writeFileSync(path.join(release,'SOURCE-MANIFEST.json'),JSON.stringify({
    version:require('../../package.json').version,platform:'win32-x64',
    files:['resources/app/package.json',manifest].map(name=>({path:name,sha256:digest(path.join(release,name))}))
  }));
  installer();
  assert.throws(installer,/Installer already exists/);
  const verify = () => run(process.execPath,'tools/packaging/windows-release-verify.cjs',release);
  const report = JSON.parse(verify());
  assert.equal(report.verified,true);
  assert.equal(report.manifestFiles,2);
  // Planted faults: changed manifest bytes, a stale setup and private data.
  const rejects = (relative,content,expected) => {
    const file = path.join(release,relative);
    const original = fs.existsSync(file) ? fs.readFileSync(file) : null;
    fs.writeFileSync(file,content);
    try { assert.throws(verify,error=>error.status===1 && expected.test(error.stderr),relative); }
    finally { if(original) fs.writeFileSync(file,original); else fs.unlinkSync(file); }
  };
  rejects(manifest,'{}',/SOURCE-MANIFEST.json differs: resources\/app\/mobile\.webmanifest/);
  rejects('PacerPreview.exe','newer than setup',/Installed folder differs: PacerPreview\.exe/);
  rejects('readings.local.json','{}',/Private or development file/);
  rejects('README.md',require('node:os').homedir(),/home path: README\.md/);
  const setup = release+'-Setup.exe';
  const fixture = path.join(temp,'sandbox');
  fs.mkdirSync(fixture);
  const install = () => run(setup,'--fixture',fixture);
  install();
  const target = path.join(fixture,'Pacer Preview');
  for(const name of fs.readdirSync(release,{recursive:true})){
    if(fs.statSync(path.join(release,name)).isFile()){
      const hash = file=>require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');
      assert.equal(hash(path.join(target,name)),hash(path.join(release,name)),name);
    }
  }
  const link = path.join(fixture,'Pacer Preview.lnk');
  const destination = run('powershell.exe','-NoProfile','-Command',"(New-Object -ComObject WScript.Shell).CreateShortcut('"+link.replaceAll("'","''")+"').TargetPath").trim();
  assert.equal(destination.toLowerCase(),path.join(target,'PacerPreview.exe').toLowerCase());
  assert.throws(install);
  assert.equal(fs.readFileSync(path.join(target,'PacerPreview.exe'),'utf8'),'fixture only');
});
