'use strict';
// Disposable folders only. IconTools.exe doubles as a small real Windows executable.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {stage,verify,hash}=require('../../tools/packaging/preview-update.cjs');
const {electron}=require('../../package.json').devDependencies;
const EXE='PacerPreview.exe',ICON='resources/app/pacer-strip.ico',tool=path.join(__dirname,'../../build/native/IconTools.exe');
const options={skip:process.platform!=='win32'&&'Windows executable resources'};
const temp=fs.realpathSync.native(os.tmpdir()),saved={TEMP:process.env.TEMP,TMP:process.env.TMP};
const embed=(exe,icon)=>execFileSync(tool,['embed',exe,icon],{windowsHide:true,stdio:'ignore'});
// A one-image icon. The embedder copies image bytes without decoding them.
function icon(file,fill){
 const image=Buffer.alloc(300,fill),head=Buffer.alloc(22);
 head.writeUInt16LE(1,2);head.writeUInt16LE(1,4);head[6]=head[7]=16;
 head.writeUInt16LE(1,10);head.writeUInt16LE(32,12);head.writeUInt32LE(image.length,14);head.writeUInt32LE(22,18);
 fs.writeFileSync(file,Buffer.concat([head,image]));
}
function fixture(t){
 const dir=fs.mkdtempSync(path.join(temp,'Pacer-icon-qa-'));
 const proofs=path.join(dir,'temp');
 fs.mkdirSync(proofs);process.env.TEMP=process.env.TMP=proofs;
 t.after(()=>{
  for(const [k,v] of Object.entries(saved))if(v===undefined)delete process.env[k];else process.env[k]=v;
  assert.equal(path.dirname(fs.realpathSync.native(dir)),temp);
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});
 });
 function image(name,version,fill,from){
  const root=path.join(dir,name),files=['resources/app/package.json',ICON];
  fs.mkdirSync(path.join(root,'resources/app'),{recursive:true});
  fs.writeFileSync(path.join(root,'START-HERE.md'),version);
  fs.writeFileSync(path.join(root,files[0]),JSON.stringify({version}));
  icon(path.join(root,ICON),fill);
  fs.copyFileSync(from,path.join(root,EXE));embed(path.join(root,EXE),path.join(root,ICON));
  fs.writeFileSync(path.join(root,'SOURCE-MANIFEST.json'),JSON.stringify({version,platform:'win32-x64',electron,files:files.map(f=>({path:f,sha256:hash(path.join(root,f))}))}));
  return root;
 }
 const prior=image('prior','previous',1,tool),root=path.join(dir,'installed');
 fs.cpSync(prior,root,{recursive:true});
 const release=image('release','update',2,path.join(prior,EXE));
 fs.mkdirSync(path.join(root,'preview-data'));
 fs.writeFileSync(path.join(root,'preview-data/setup.json'),'original settings');
 const embedder=path.join(dir,'IconTools.exe');fs.copyFileSync(tool,embedder);
 const approved={runtime:hash(path.join(prior,EXE)),embedder:hash(embedder),icon:hash(path.join(release,ICON))};
 return {dir,proofs,args:{root,release,source:path.join(release,'resources/app'),oldVersion:'previous',version:'update',runtime:{prior,embedder,approved}}};
}
const listing=root=>fs.readdirSync(root,{recursive:true}).sort().map(n=>{const f=path.join(root,n);return fs.statSync(f).isFile()?n+' '+hash(f):n});
function refuses(f,message){
 const before=listing(f.args.root);
 assert.throws(()=>stage(f.args),message);
 assert.deepEqual(listing(f.args.root),before,'A refusal must leave the installation untouched');
 assert.deepEqual(fs.readdirSync(f.proofs),[]);
}
test('an icon-only executable is swapped in, and undo restores the prior one beside newer history',options,t=>{
 const f=fixture(t),{root,release,runtime}=f.args,next=hash(path.join(release,EXE)),data=path.join(root,'preview-data');
 assert.notEqual(next,runtime.approved.runtime);
 const u=stage(f.args);
 assert.equal(u.executable,next);
 assert.equal(hash(path.join(root,EXE)),runtime.approved.runtime,'Staging alone changes nothing');
 u.swap();
 assert.equal(hash(path.join(root,EXE)),next);assert.equal(verify(root,'update'),2);
 assert.equal(hash(path.join(u.backup,EXE)),runtime.approved.runtime);
 assert.deepEqual(fs.readdirSync(u.pending,{recursive:true}),['resources'],'The updater removes an empty incoming folder');
 fs.writeFileSync(path.join(data,'history'),'more');
 u.undo();
 assert.equal(hash(path.join(root,EXE)),runtime.approved.runtime);assert.equal(verify(root,'previous'),2);
 assert.equal(fs.readFileSync(path.join(data,'setup.json'),'utf8'),'original settings');
 assert.equal(fs.readFileSync(path.join(data,'history'),'utf8'),'more');
 assert.deepEqual(fs.readdirSync(f.proofs),[],'The disposable proof is removed');
});
test('a failed executable move returns every earlier item to the previous release',options,t=>{
 for(const blocked of ['backup','installed']){
  const f=fixture(t),{root,runtime}=f.args,u=stage(f.args);
  if(blocked==='backup')fs.writeFileSync(path.join(u.backup,EXE),'another writer');
  else{
   const rename=fs.renameSync;
   t.mock.method(fs,'renameSync',(a,b)=>{if(a===path.join(u.pending,EXE))throw Object.assign(Error('busy'),{code:'EBUSY'});return rename(a,b)});
  }
  assert.throws(()=>u.swap());
  t.mock.restoreAll();
  assert.equal(hash(path.join(root,EXE)),runtime.approved.runtime,blocked);
  assert.equal(verify(root,'previous'),2);assert.equal(verify(u.pending,'update'),2);
 }
});
test('an executable changed after staging is refused before anything moves',options,t=>{
 const f=fixture(t),u=stage(f.args);
 fs.appendFileSync(path.join(u.pending,EXE),'x');
 assert.throws(()=>u.swap(),/not the verified update/);
 assert.equal(hash(path.join(f.args.root,EXE)),f.args.runtime.approved.runtime);
 assert.equal(verify(f.args.root,'previous'),2);
});
const bad={
 'a release executable with one other byte changed':[f=>{
  const file=path.join(f.args.release,EXE),b=fs.readFileSync(file);b[0x4e]^=1;fs.writeFileSync(file,b);
 },/more than the approved icon/],
 'a release executable that still has the old icon':[f=>fs.copyFileSync(path.join(f.args.runtime.prior,EXE),path.join(f.args.release,EXE)),/more than the approved icon/],
 'an untrusted prior executable':[f=>fs.appendFileSync(path.join(f.args.runtime.prior,EXE),'x'),/not the trusted runtime/],
 'an untrusted embedder':[f=>fs.appendFileSync(f.args.runtime.embedder,'x'),/embedder is not the trusted build/],
 'unapproved artwork':[f=>{f.args.runtime.approved.icon='0'.repeat(64)},/not the approved artwork/],
 'a personalized installed executable':[f=>fs.appendFileSync(path.join(f.args.root,EXE),'x'),/not the trusted prior runtime/],
 'a redirected prior release':[f=>{
  const link=path.join(f.dir,'link');fs.symlinkSync(f.args.runtime.prior,link,'junction');f.args.runtime.prior=link;
 },/redirected/]
};
for(const [name,[spoil,message]] of Object.entries(bad))test('refuses '+name,options,t=>{const f=fixture(t);spoil(f);refuses(f,message)});
