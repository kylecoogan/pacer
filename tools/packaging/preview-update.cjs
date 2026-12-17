'use strict';
// Only the app resources and its two public metadata files are replaceable, plus
// PacerPreview.exe when the caller supplies a trusted runtime (see iconOnly).
// Neither collectors nor any data/profile path is an installation target.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const json=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const slots=['resources/app','START-HERE.md','SOURCE-MANIFEST.json'];
const {electron}=require('../../package.json').devDependencies;
const EXE='PacerPreview.exe',ICON='resources/app/pacer-strip.ico';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function inside(root,rel){
 const f=path.resolve(root,rel);
 assert.ok(f.startsWith(root+path.sep),'Outside preview directory');
 assert.equal(fs.realpathSync.native(f).toLowerCase(),f.toLowerCase(),'Refusing redirected path');
 assert.ok(!fs.lstatSync(f).isSymbolicLink());
 return f;
}
function verify(dir,version,source){
 const info=json(inside(dir,slots[2]));
 assert.equal(info.version,version);
 assert.equal(info.platform,'win32-x64');
 assert.equal(info.electron,electron,'A resource update cannot replace Electron. Use a complete build with the pinned runtime.');
 assert.ok(info.files.length>0);
 const expected=new Set();
 for(const row of info.files){
  const file=inside(dir,row.path);
  assert.ok(file.startsWith(inside(dir,slots[0])+path.sep),'Expected an application file');
  assert.ok(!expected.has(file));expected.add(file);
  assert.equal(hash(file),row.sha256,'Changed payload file '+row.path);
  if(source)assert.equal(hash(inside(source,path.relative(inside(dir,slots[0]),file))),row.sha256,'Build is behind source');
 }
 for(const item of fs.readdirSync(inside(dir,slots[0]),{recursive:true,withFileTypes:true})){
  if(item.isDirectory())continue;
  assert.ok(item.isFile()&&expected.has(path.join(item.parentPath,item.name)),'Unexpected file in app folder');
 }
 assert.equal(json(inside(dir,'resources/app/package.json')).version,version);
 inside(dir,slots[1]);
 return info.files.length;
}
// Proves that the release executable is the trusted prior one with only its icon changed:
// embedding the approved icon in a disposable copy of the prior must give identical bytes.
// approved holds the pinned SHA-256 of the prior executable, the embedder and the icon.
function iconOnly({prior,embedder,approved},release){
 const dir=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'Pacer-icon-proof-'));
 try{
  function copy(from,name,expected,message){
   const to=path.join(dir,name);
   fs.copyFileSync(from,to,fs.constants.COPYFILE_EXCL);
   assert.equal(hash(to),expected,message);
   return to;
  }
  const exe=copy(inside(prior,EXE),EXE,approved.runtime,'Prior executable is not the trusted runtime');
  const tool=copy(inside(path.dirname(embedder),path.basename(embedder)),'IconTools.exe',approved.embedder,'Icon embedder is not the trusted build');
  const icon=copy(inside(release,ICON),'approved.ico',approved.icon,'Release icon is not the approved artwork');
  execFileSync(tool,['embed',exe,icon],{cwd:dir,windowsHide:true,timeout:60000,stdio:'ignore'});
  const after=hash(exe);
  assert.equal(hash(inside(release,EXE)),after,'Release executable differs from the trusted runtime by more than the approved icon');
  return {before:approved.runtime,after};
 }finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200})}
}
function stage({root,release,oldVersion,version,source,runtime}){
 const expectedRoot=fs.realpathSync.native(root);
 assert.equal(expectedRoot.toLowerCase(),path.resolve(root).toLowerCase(),'Preview installation was redirected.');
 verify(root,oldVersion);verify(release,version,source);
 const exe=runtime?iconOnly(runtime,release):null,items=exe?[...slots,EXE]:slots;
 const verifyOld=dir=>{
  verify(dir,oldVersion);
  if(exe)assert.equal(hash(inside(dir,EXE)),exe.before,'Executable is not the trusted prior runtime');
 };
 const verifyNew=dir=>{
  verify(dir,version,source);
  if(exe)assert.equal(hash(inside(dir,EXE)),exe.after,'Executable is not the verified update');
 };
 verifyOld(root);
 const backup=fs.mkdtempSync(path.join(root,'rollback-'+oldVersion+'-'));
 const pending=fs.mkdtempSync(path.join(root,'incoming-'+version+'-'));
 for(const dest of [backup,pending]){
  assert.equal(path.dirname(fs.realpathSync.native(dest)).toLowerCase(),expectedRoot.toLowerCase());
  fs.mkdirSync(path.join(dest,'resources'));
 }
 for(const rel of items)fs.cpSync(inside(release,rel),path.join(pending,rel),{recursive:true,force:false,errorOnExist:true});
 verifyNew(pending);
 const journal=[];
 function move(from,to,rel){
  assert.ok([root,backup,pending].includes(from)&&[root,backup,pending].includes(to)&&items.includes(rel));
  const src=inside(from,rel),dest=path.join(to,rel);
  assert.equal(fs.realpathSync.native(path.dirname(dest)).toLowerCase(),path.dirname(dest).toLowerCase());
  assert.ok(!fs.existsSync(dest));
  fs.renameSync(src,dest);
 }
 function undo(){
  for(const entry of journal.slice().reverse()){
   move(entry.to,entry.from,entry.rel);journal.pop();
  }
  verifyOld(root);
 }
 function swap(){
  assert.equal(journal.length,0);
  verifyOld(root);verifyNew(pending);
  try{
   for(const rel of items){
    for(const [from,to] of [[root,backup],[pending,root]]){
     move(from,to,rel);journal.push({from,to,rel});
    }
   }
   verifyNew(root);verifyOld(backup);
  }catch(e){undo();throw e}
 }
 return {backup,pending,executable:exe?.after,swap,undo};
}
module.exports={hash,json,inside,stage,verify,sleep};
