'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {compile,providers,common} = require('./windows-build.cjs');
const root = path.resolve(__dirname, '../..');
const allowed = new Set(require('../runtime.cjs').windows);
const release = path.resolve(process.argv[2]);
const setup = release+'-Setup.exe';
if(fs.existsSync(setup)) throw Error('Installer already exists. Choose a new release name.');
const required = new Set(['PacerPreview.exe','collectors/runtime/node.exe','collectors/runtime/LICENSE']);
for(const [name,{exe,files}] of Object.entries(providers)){
  for(const file of [...common,...files,exe,'package.json']) required.add('collectors/'+name+'/'+file);
}
required.add('collectors/Claude/PtyHost.exe');
const runtime = new Set(('chrome_100_percent.pak chrome_200_percent.pak d3dcompiler_47.dll dxcompiler.dll dxil.dll ffmpeg.dll icudtl.dat LICENSE LICENSES.chromium.html resources.pak snapshot_blob.bin v8_context_snapshot.bin version vk_swiftshader.dll vk_swiftshader_icd.json vulkan-1.dll resources/default_app.asar SOURCE-MANIFEST.json START-HERE.md README.md').split(' '));
// Approve this one app asset by exact path. Other web manifests stay refused.
const webManifest = 'resources/app/mobile.webmanifest';
const files = [];
function scan(dir){
  for(const name of fs.readdirSync(dir)){
    const file = path.join(dir,name);
    const relative = path.relative(release,file).split(path.sep).join('/');
    const stat = fs.lstatSync(file);
    if(stat.isDirectory()){ scan(file); continue; }
    const app = relative.startsWith('resources/app/') &&
      (relative === webManifest || /\.(cjs|js|html|css|md|ico|exe|manifest|cs)$/i.test(name) ||
        ['package.json','package-lock.json','COLOR-REFERENCES.json','pacer-strip.png'].includes(name))
      && !/\.local\.|^\.|^(credentials|settings|history|auth)\./i.test(name)
      && allowed.has(relative.slice('resources/app/'.length));
    if(!stat.isFile() || !(required.delete(relative) || runtime.has(relative) || /^locales\/[\w-]+\.pak$/.test(relative) || app))
      throw Error('Unexpected release file: '+relative+'. Rebuild from a clean staging directory.');
    files.push(relative);
  }
}
scan(release);
if(required.size) throw Error('Incomplete release: '+[...required].join(', '));
const temp = fs.mkdtempSync(path.join(path.dirname(release),'.setup-'));
try {
  const zip = path.join(temp,'payload.zip');
  const list = path.join(temp,'files.txt');
  fs.writeFileSync(list,files.join('\n'));
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',[
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    '$zip=[IO.Compression.ZipFile]::Open($env:PAYLOAD,"Create")',
    'try { foreach($name in [IO.File]::ReadAllLines($env:FILE_LIST)){ [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,[IO.Path]::Combine($env:RELEASE_ROOT,$name),$name) } } finally { $zip.Dispose() }'
  ].join(';')],{env:{...process.env,PAYLOAD:zip,FILE_LIST:list,RELEASE_ROOT:release},windowsHide:true,stdio:'inherit'});
  const output = path.join(temp,'Setup.exe');
  compile(output,path.join(root,'platform/windows/windows-build-installer.cs'),['/target:winexe','/win32icon:'+path.join(root,'assets/pacer-strip.ico'),'/resource:'+zip+',payload','/reference:System.Windows.Forms.dll,System.IO.Compression.dll,System.IO.Compression.FileSystem.dll']);
  fs.renameSync(output,setup);
  console.log(setup);
} finally {fs.rmSync(temp,{recursive:true,force:true});}
