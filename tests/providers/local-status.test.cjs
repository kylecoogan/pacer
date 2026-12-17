const{test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),L=require('../../build/app/providers/local-status.cjs'),M=require('../../build/app/usage/models.cjs');
const listen=s=>new Promise(r=>s.listen(0,'127.0.0.1',()=>r(s.address().port))),close=s=>new Promise(r=>s.close(r));
test('live loopback route loss and recovery clears old guidance and reads fresh source',async()=>{
 const at=new Date().toISOString(),reset=new Date(Date.now()+7*86400000).toISOString(),raw={pace:[{latest:{limitId:'codex',observedAt:at,startAt:at,resetAt:reset},remaining:50,budget:{status:'budget',today:6,allocation:7}}]};
 const server=http.createServer((q,r)=>{r.setHeader('Content-Type','application/json');r.end(JSON.stringify(raw));});
 const port=await listen(server);try{assert.equal(M.normalize('Codex',await L.read(port)).daily,6);await close(server);assert.equal(M.normalize('Codex',await L.read(port)).daily,null);await new Promise(r=>server.listen(port,'127.0.0.1',r));raw.pace[0].budget.today=5;assert.equal(M.normalize('Codex',await L.read(port)).daily,5);}finally{if(server.listening)await close(server);}
});
test('malformed, refused, truncated, oversize and hanging status responses finish unavailable',async()=>{
 let mode='malformed';const server=http.createServer((q,r)=>{if(mode==='hang')return;if(mode==='truncated'){r.writeHead(200,{'Content-Length':999});r.end('{}');return;}if(mode==='refused'){r.writeHead(503);r.end('{}');return;}r.end(mode==='oversize'?'x'.repeat(1024):'not json');});
 const port=await listen(server);try{for(mode of ['malformed','refused','oversize','truncated','hang'])assert.equal(await L.read(port,{timeout:100,maxBytes:100}),null,mode);}finally{server.closeAllConnections();await close(server);}
});
