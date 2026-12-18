'use strict';
// What the prompt hook keeps between prompts: enough to stay quiet, and nothing private.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{PassThrough}=require('node:stream');
const {session,news,name}=require('../../build/app/agents/hook-memory.cjs');
const day=86400000,start=Date.parse('2027-05-03T16:00Z');
function memory(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'Pacer hook '));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,name);
 return {dir,file,text:()=>fs.readFileSync(file,'utf8'),sessions:()=>JSON.parse(fs.readFileSync(file,'utf8')).sessions};
}
const answer=(reason='ahead-of-plan')=>({provider:'Claude',suggestion:{option:'slow'},options:[{id:'more',provider:'Claude'}],
 providers:[{name:'Claude',state:'fast',reasons:[reason],weekLeft:33,aheadBy:10,resetAt:new Date(start+3*day).toISOString(),dayEnds:new Date(start+day/3).toISOString()}]});
function input(text,end=true){const s=new PassThrough();s.write(text);if(end)s.end();return s}
test('neither the session id nor the prompt reaches the disk',async t=>{
 const m=memory(t),id='session-5b1f-private';
 const read=await session(input(JSON.stringify({session_id:id,prompt:'private words',cwd:'private folder'})));
 assert.equal(read,id);assert.equal(news(m.file,read,answer(),start),true);
 assert.doesNotMatch(m.text(),/session-5b1f|private/);
 assert.deepEqual(fs.readdirSync(m.dir),[name],'no temporary file stays behind');
 assert.deepEqual(Object.keys(m.sessions()[0]).sort(),['at','id','seen']);
 assert.deepEqual(Object.keys(m.sessions()[0].seen[0]).sort(),['ahead','day','key','reset','week']);
});
test('the file keeps 200 sessions, 12 situations for each, and nothing older than 8 days',t=>{
 const m=memory(t);
 for(let i=0;i<205;i++)news(m.file,'s'+i,answer(),start+i);
 assert.equal(m.sessions().length,200);
 assert.equal(news(m.file,'s204',answer(),start+300),false,'the newest are kept');
 assert.equal(news(m.file,'s0',answer(),start+300),true,'the oldest are dropped');
 for(let i=0;i<15;i++)news(m.file,'busy',answer('reason-'+i),start+400);
 assert.equal(m.sessions().at(-1).seen.length,12);
 assert.equal(news(m.file,'new',answer(),start+8*day+1000),true);
 assert.equal(m.sessions().length,1);
});
test('too much input, input that never ends, and input that is not JSON all give no session',async()=>{
 const big=JSON.stringify({session_id:'a',prompt:'x'.repeat(8*1024*1024)});
 assert.equal(await session(input(big)),null);
 assert.equal(await session(input(JSON.stringify({session_id:'a',prompt:'x'.repeat(1024*1024)}))),'a');
 const began=performance.now();
 assert.equal(await session(input('{"session_id":"a"}',false)),null);
 const waited=performance.now()-began;assert.ok(waited>=400&&waited<5000,String(waited));
 for(const text of ['','not json','null','{"session_id":7}','{"session_id":""}'])assert.equal(await session(input(text)),null);
});
test('a file that cannot be saved or read never stops the message',t=>{
 const m=memory(t);
 fs.mkdirSync(m.file);
 for(let i=0;i<2;i++)assert.equal(news(m.file,'a',answer(),start),true);
 assert.deepEqual(fs.readdirSync(m.dir),[name]);
 assert.equal(news(path.join(m.dir,'missing','x.json'),'a',answer(),start),true);
 assert.equal(news(m.file,null,answer(),start),true);
});
