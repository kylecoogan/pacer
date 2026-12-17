'use strict';
const http=require('node:http');
function read(port,{timeout=10000,maxBytes=8*1024*1024}={}){return new Promise(resolve=>{
 let finished=false,response,timer;const done=value=>{if(!finished){finished=true;clearTimeout(timer);resolve(value);}};
 const req=http.get({hostname:'127.0.0.1',port,path:'/api/status',timeout,headers:{Accept:'application/json'}},res=>{
  response=res;res.setEncoding('utf8');
  if(res.statusCode!==200){res.resume();return done(null);}
  let body='',size=0;res.on('data',chunk=>{size+=Buffer.byteLength(chunk);if(size>maxBytes){done(null);res.destroy();req.destroy();return;}body+=chunk;});
  res.on('end',()=>{try{const raw=JSON.parse(body);done(raw&&typeof raw==='object'?raw:null);}catch{done(null);}});
  res.on('error',()=>done(null));res.on('aborted',()=>done(null));
 });timer=setTimeout(()=>{done(null);response?.destroy();req.destroy();},Math.max(1,timeout));req.on('timeout',()=>{done(null);response?.destroy();req.destroy();});req.on('error',()=>done(null));
});}
function refresh(name,{timeout=45000,maxBytes=8*1024*1024}={}){
 const routes={Codex:{port:4317,header:'x-codex-pace',path:'/api/refresh?client=pacer-strip-manual'},Claude:{port:4318,header:'x-claude-pacer',path:'/api/refresh'}};
 if(!Object.hasOwn(routes,name))return Promise.resolve(null);const config=routes[name];
 return new Promise(resolve=>{let finished=false,response,timer;const done=v=>{if(!finished){finished=true;clearTimeout(timer);resolve(v);}};
  const req=http.request({hostname:'127.0.0.1',port:config.port,path:config.path,method:'POST',timeout,headers:{Accept:'application/json',[config.header]:'local','Content-Length':0}},res=>{
   response=res;res.setEncoding('utf8');let body='',size=0;res.on('data',chunk=>{size+=Buffer.byteLength(chunk);if(size>maxBytes){done(null);res.destroy();req.destroy();return;}body+=chunk;});
   res.on('end',()=>{try{const raw=JSON.parse(body);done(raw&&typeof raw==='object'?{status:res.statusCode,raw}:null);}catch{done(null);}});res.on('error',()=>done(null));res.on('aborted',()=>done(null));
  });timer=setTimeout(()=>{done(null);response?.destroy();req.destroy();},Math.max(1,timeout));req.on('timeout',()=>{done(null);response?.destroy();req.destroy();});req.on('error',()=>done(null));req.end();
 });
}
module.exports={read,refresh};
