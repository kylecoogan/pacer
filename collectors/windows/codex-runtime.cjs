'use strict';
const fs=require('node:fs'),path=require('node:path');

// Desktop updates retire versioned executables while the meter stays open.
// Follow only that same installed Desktop bin directory; an explicit external
// executable is never silently replaced with another installation.
function resolve(executable,{io=fs,env=process.env}={}){
 if(typeof executable!=='string'||!executable)return executable;
 if(io.existsSync(executable))return executable;
 if(!env.LOCALAPPDATA)return executable;
 const bin=path.resolve(env.LOCALAPPDATA,'OpenAI','Codex','bin');
 const relative=path.relative(bin,path.resolve(executable));
 const parts=relative.split(path.sep);
 if(!relative||path.isAbsolute(relative)||parts.some(p=>p==='..')||parts.length>2||parts.at(-1).toLowerCase()!=='codex.exe')return executable;
 const candidates=[];
 try{
  for(const name of io.readdirSync(bin)){
   const file=path.join(bin,name,'codex.exe');
   try{const stat=io.statSync(file);if(stat.isFile())candidates.push({file,time:stat.mtimeMs});}catch{}
  }
  const direct=path.join(bin,'codex.exe');
  try{const stat=io.statSync(direct);if(stat.isFile())candidates.push({file:direct,time:stat.mtimeMs});}catch{}
 }catch{}
 return candidates.sort((a,b)=>b.time-a.time)[0]?.file||executable;
}
module.exports={resolve};
