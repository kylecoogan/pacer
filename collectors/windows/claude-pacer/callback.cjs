// Supported Claude Code statusLine command: only allowlisted quota fields leave stdin.
const fs=require('node:fs'),path=require('node:path'),S=require('./source.cjs');
let input='';process.stdin.setEncoding('utf8');
process.stdin.on('data',chunk=>{input+=chunk;if(input.length>1000000)process.exit(1)});
process.stdin.on('end',()=>{try{const safe=S.sanitize(JSON.parse(input));const file=path.join(__dirname,'callback.local.json'),tmp=file+'.tmp';fs.writeFileSync(tmp,JSON.stringify(safe,null,2));fs.renameSync(tmp,file);const week=safe.windows.find(w=>w.slot==='seven_day');process.stdout.write(week?'Claude Pacer: '+(100-week.usedPercent).toFixed(1)+'% last reported weekly remaining':'Claude Pacer: quota not supplied');}catch{process.stdout.write('Claude Pacer: callback quota unavailable');process.exitCode=1;}});
