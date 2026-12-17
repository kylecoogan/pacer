'use strict';
// Builds into a disposable folder. No test presses a key, moves the pointer,
// opens a window or reads an app's contents.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawn,spawnSync}=require('node:child_process');
const {build,helpers,testHelpers}=require('./build-native.cjs');
const script=path.join(__dirname,'build-native.cjs');
const options={skip:process.platform!=='win32'&&'Windows executables'};
let dir,out,keys;
const run=(name,...args)=>spawnSync(path.join(out,name),args.map(String),{encoding:'utf8',windowsHide:true,timeout:10000});
const cli=(...args)=>spawnSync(process.execPath,[script,...args],{cwd:dir,encoding:'utf8',windowsHide:true});
function pe(file){
 const raw=fs.readFileSync(file),at=raw.readUInt32LE(60);
 return {raw,machine:raw.readUInt16LE(at+4),subsystem:raw.readUInt16LE(at+92)};
}
test.before(()=>{
 dir=fs.mkdtempSync(path.join(os.tmpdir(),'pacer-native-test-'));out=path.join(dir,'native');keys=path.join(dir,'keys');
 if(!options.skip){build(out);build(keys,{testOnly:true})}
});
test.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200}));

test('an output directory is required and the source folder is refused',options,()=>{
 for(const args of [[],['--test-only'],['--unknown'],['a','b'],['']])assert.equal(cli(...args).status,2,args.join(' '));
 for(const bad of [__dirname,path.join(__dirname,'bin')])assert.throws(()=>build(bad),/outside the native source folder/);
 assert.throws(()=>build(),/required/);
 assert.deepEqual(fs.readdirSync(dir).sort(),['keys','native']);
});
test('a relative output path resolves from the current folder, and key senders stay separate',options,()=>{
 const result=cli('--test-only','relative/out');
 assert.equal(result.status,0,result.stderr);
 assert.deepEqual(fs.readdirSync(path.join(dir,'relative/out')).sort(),[...testHelpers].sort());
 assert.deepEqual(fs.readdirSync(out).sort(),[...helpers].sort());
});
test('each helper keeps its platform, window type and display scaling',options,()=>{
 for(const name of helpers){
  const {raw,machine,subsystem}=pe(path.join(out,name));
  assert.equal(machine,name==='IdentityProbe.exe'?0x8664:0x14c,name);
  assert.equal(subsystem,name==='ShortcutRelease.exe'?2:3,name);
  assert.equal(raw.includes('PerMonitorV2'),['IdentityProbe.exe','TaskbarProbe.exe'].includes(name),name);
 }
});
test('helpers refuse missing or unsafe arguments',options,()=>{
 assert.equal(run('IdentityProbe.exe').status,2);
 assert.equal(run('ClaudeDuetRead.exe','unknown').status,2);
 assert.equal(run('ShortcutRelease.exe').status,2);
 assert.equal(run('ShortcutRelease.exe',process.pid,13).status,2,'Enter is not a Pacer shortcut key');
 assert.equal(run('HoverWatch.exe',process.pid,'C:\\other.exe').status,2);
 for(const name of testHelpers)assert.equal(spawnSync(path.join(keys,name),[],{windowsHide:true}).status,2);
});
test('the Duet reader parses only its fixture here',options,()=>assert.equal(run('ClaudeDuetRead.exe','--test').status,0));
test('taskbar geometry is valid JSON',options,()=>{
 const result=run('TaskbarProbe.exe');assert.equal(result.status,0,result.stderr);
 const value=JSON.parse(result.stdout);assert.ok(Array.isArray(value.bars));assert.equal(value.inspection,null);
});
test('the shortcut watcher ends when its parent has gone',options,()=>{
 const gone=spawnSync(process.execPath,['-e','0'],{windowsHide:true});
 assert.equal(run('ShortcutRelease.exe',gone.pid,135).status,0);
});
test('the hover watcher reports its owner and ends with it',options,async()=>{
 const owner=spawn(process.execPath,['-e','setTimeout(()=>{},30000)'],{windowsHide:true,stdio:'ignore'});
 const watcher=spawn(path.join(out,'HoverWatch.exe'),[String(owner.pid),process.execPath],{windowsHide:true,stdio:['ignore','pipe','ignore']});
 try{
  const ended=new Promise(resolve=>watcher.once('exit',resolve));
  const first=await new Promise((resolve,reject)=>{watcher.stdout.once('data',resolve);watcher.once('error',reject);watcher.once('exit',code=>reject(Error('Ended early with '+code)))});
  assert.equal(first.toString().trim(),'outside');
  owner.kill();assert.equal(await ended,0);
 }finally{owner.kill();watcher.kill()}
});
test('the icon tool embeds every image unchanged and can no longer draw one',options,()=>{
 // Same nine sizes as the Quarter icon. Distinct bytes stand in for the art.
 const sizes=[16,20,24,32,40,48,64,128,256],head=Buffer.alloc(6+16*sizes.length),images=sizes.map((size,i)=>Buffer.alloc(400+i,i+1));
 head.writeUInt16LE(1,2);head.writeUInt16LE(sizes.length,4);
 let offset=head.length;
 const group=[Buffer.from(head.subarray(0,6))];
 sizes.forEach((size,i)=>{
  const at=6+i*16;
  head[at]=head[at+1]=size%256;head.writeUInt16LE(1,at+4);head.writeUInt16LE(32,at+6);
  head.writeUInt32LE(images[i].length,at+8);head.writeUInt32LE(offset,at+12);offset+=images[i].length;
  const id=Buffer.alloc(2);id.writeUInt16LE(60000+i);group.push(Buffer.from(head.subarray(at,at+12)),id);
 });
 const ico=path.join(dir,'fixture.ico'),exe=path.join(dir,'fixture.exe'),again=path.join(dir,'again.exe');
 fs.writeFileSync(ico,Buffer.concat([head,...images]));
 for(const file of [exe,again]){fs.copyFileSync(path.join(out,'HoverWatch.exe'),file);assert.equal(run('IconTools.exe','embed',file,ico).status,0)}
 const raw=fs.readFileSync(exe);
 assert.ok(raw.includes(Buffer.concat(group)),'The icon group lists every size');
 for(const image of images)assert.ok(raw.includes(image));
 assert.deepEqual(raw,fs.readFileSync(again),'The same inputs give the same executable');
 const made=[path.join(dir,'old.ico'),path.join(dir,'old.png')];
 assert.equal(run('IconTools.exe','build',...made).status,2);
 assert.ok(made.every(file=>!fs.existsSync(file)));
});
