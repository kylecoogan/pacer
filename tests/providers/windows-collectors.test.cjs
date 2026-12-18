'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {PassThrough}=require('node:stream'),{EventEmitter}=require('node:events');
const root=path.resolve(__dirname,'../..'),{Collector}=require('../../collectors/windows/collector.cjs');
const hour=3600000;
async function failing(error){
 const collector=new Collector({executable:process.execPath,profile:root,spawnProcess(){
  const proc=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough(),kill(){}});
  proc.stdin.on('data',chunk=>{for(const line of String(chunk).trim().split('\n')){
   const {id,method}=JSON.parse(line);
   if(id)proc.stdout.write(JSON.stringify({id,...(method==='initialize'?{result:{}}:{error})})+'\n');
  }});
  return proc;
 }});
 try{await collector.read()}catch(e){return e}finally{collector.stop()}
}
test('the Codex collector tells an expired sign-in from other failures, without passing the message on',async()=>{
 const expired=await failing({code:-32600,message:'PRIVATE authentication required to read rate limits'});
 assert.equal(expired.actionRequired,'sign-in');assert.doesNotMatch(expired.message,/PRIVATE/);
 assert.equal((await failing({code:-32603,message:'network failed'})).actionRequired,undefined);
});
// Collectors work through their whole history after each new reading. If they format every row again, a status
// check takes longer than the app waits, and agents lose a good reading.
for(const file of ['src/pace/active-time.js','collectors/windows/active-time.js','collectors/windows/claude-pacer/active-time.js','collectors/mac/mac-collector-active-time.cjs'])
test(file+' formats a saved time once',()=>{
 const original=Intl.DateTimeFormat.prototype.formatToParts;
 let calls=0;
 Intl.DateTimeFormat.prototype.formatToParts=function(...args){calls++;return original.apply(this,args)};
 try{
  delete require.cache[path.join(root,file)];
  const A=require(path.join(root,file)),start=Date.parse('2026-10-05T07:00:00Z'),settings={timezone:'America/Los_Angeles',startHour:8,endHour:24};
  const hours=()=>A.duration(start,start+168*hour,settings)/hour;
  assert.equal(hours(),7*16);
  const first=calls;
  for(let i=0;i<50;i++)hours();
  assert.ok(first<=168*4,first+' calls');assert.equal(calls,first);
 }finally{Intl.DateTimeFormat.prototype.formatToParts=original}
});
test('the Windows collectors keep equal copies of the waking-hours code',()=>{
 const read=file=>fs.readFileSync(path.join(root,'collectors/windows',file),'utf8').replace(/\r/g,'');
 assert.equal(read('active-time.js'),read('claude-pacer/active-time.js'));
});
