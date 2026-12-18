'use strict';
// The last team data fetched from the sync server, so team commands still answer offline.
// It has its own reader and size cap (1 MB, room for 16 full 64 KB snapshots); it is never read by the
// 32 KB local-report reader. A cache from another server address is ignored.
const fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const cacheLimit=1024*1024;
function cache({file}){
 return {
  // { server, fetchedAt (ms, this computer's clock), serverTime, members } or null.
  read(server){
   try{
    const stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.size>cacheLimit)return null;
    const value=JSON.parse(fs.readFileSync(file,'utf8'));
    if(value?.version!==1||value.server!==server||!Number.isSafeInteger(value.fetchedAt)||!Array.isArray(value.members))return null;
    return value;
   }catch{return null}
  },
  // Saves the data, or removes the old cache when the data is over the cap. Returns whether it was saved.
  write({server,fetchedAt,serverTime,members}){
   const text=JSON.stringify({version:1,server,fetchedAt,serverTime,members});
   if(Buffer.byteLength(text)>cacheLimit){this.clear();return false}
   fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
   const tmp=file+'.'+randomUUID()+'.tmp';
   try{fs.writeFileSync(tmp,text,{flag:'wx',mode:0o600});fs.renameSync(tmp,file)}
   finally{try{fs.unlinkSync(tmp)}catch{}}
   return true;
  },
  clear(){try{fs.unlinkSync(file)}catch(e){if(e.code!=='ENOENT')throw e}},
 };
}
module.exports={cache,cacheLimit};
