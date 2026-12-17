'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {stage,verify,hash}=require('../../tools/packaging/preview-update.cjs');
const {electron}=require('../../package.json').devDependencies;
function fixture(t){
 const dir=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'Pacer-update-qa-'));
 t.after(()=>{if(fs.realpathSync.native(dir).startsWith(fs.realpathSync.native(os.tmpdir())+path.sep)&&/^Pacer-update-qa-\w+$/.test(path.basename(dir)))fs.rmSync(dir,{recursive:true,force:true})});
 function image(version){
  const root=path.join(dir,version);
  const app=path.join(root,'resources/app');
  fs.mkdirSync(app,{recursive:true});
  fs.writeFileSync(path.join(root,'START-HERE.md'),version);
  fs.writeFileSync(path.join(app,'package.json'),JSON.stringify({version}));
  const name='resources/app/package.json';
  fs.writeFileSync(path.join(root,'SOURCE-MANIFEST.json'),JSON.stringify({version,platform:'win32-x64',electron,files:[{path:name,sha256:hash(path.join(root,name))}]}));
  return root;
 }
 const root=image('previous'),release=image('update');
 const local=path.join(root,'preview-data');fs.mkdirSync(local);
 fs.writeFileSync(path.join(local,'setup.json'),'original settings');
 return {root,release,source:path.join(release,'resources/app'),oldVersion:'previous',version:'update'};
}
test('update and rollback preserve the independent profile, including newer history',t=>{
 const f=fixture(t),u=stage(f),p=path.join(f.root,'preview-data');
 u.swap();assert.equal(verify(f.root,'update'),1);
 fs.writeFileSync(path.join(p,'history'),'more');
 u.undo();assert.equal(verify(f.root,'previous'),1);
 assert.equal(fs.readFileSync(path.join(p,'setup.json'),'utf8'),'original settings');
 assert.equal(fs.readFileSync(path.join(p,'history'),'utf8'),'more');
});
test('new or modified files prevent replacement of a personalized runtime',t=>{
 const f=fixture(t);
 fs.writeFileSync(path.join(f.root,'resources/app/extra'),'stay here');
 assert.throws(()=>stage(f),/Unexpected file/);
 fs.writeFileSync(path.join(f.root,'resources/app/package.json'),'changed');
 assert.throws(()=>stage(f),/Changed payload/);
});
test('a resource update refuses a different Electron runtime before staging any files',t=>{
 for(const target of ['root','release']){
  const f=fixture(t),file=path.join(f[target],'SOURCE-MANIFEST.json');
  const manifest=JSON.parse(fs.readFileSync(file,'utf8'));
  fs.writeFileSync(file,JSON.stringify({...manifest,electron:'44.5.1'}));
  const original=fs.readdirSync(f.root);
  assert.throws(()=>stage(f),/cannot replace Electron/);
  assert.deepEqual(fs.readdirSync(f.root),original);
 }
});
test('if metadata cannot be moved, already replaced application files return to the previous release',t=>{
 const f=fixture(t),u=stage(f);
 fs.writeFileSync(path.join(u.backup,'START-HERE.md'),'another writer');
 assert.throws(()=>u.swap());
 assert.equal(verify(f.root,'previous'),1);
 assert.equal(verify(u.pending,'update'),1);
});
