'use strict';
// The member token, kept in the operating system's per-user protected store. Never a plain-text file.
// Windows: DPAPI (CurrentUser scope, with Pacer's own entropy) through Windows PowerShell's
// System.Security.Cryptography.ProtectedData, so the Electron app and the plain-Node CLI read the same
// value. Electron's safeStorage is not used because plain Node cannot read it. The token passes through
// standard input, never the command line. Only the encrypted blob is written to disk.
// macOS and Linux are not supported in v1 and throw an error with code 'unsupported'.
// Every call is synchronous and starts PowerShell, so it takes about 0.7 s or more. The app must read the
// token once and keep it in memory, not read it for every snapshot it sends.
// read() returns null when no token is saved or the saved blob is not this user's; it throws code
// 'secure_store' when the protected store itself cannot be used (PowerShell missing, blocked or too slow).
const fs=require('node:fs'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const entropy='pacer-team-token-v1';
const maxBlob=8192;
function unsupported(platform){
 if(platform==='win32')return;
 const e=Error('Team mode keeps its token in Windows protected storage. This system is not supported yet.');
 e.code='unsupported';
 throw e;
}
function powershell(script,input){
 const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
 const prelude="$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';Add-Type -AssemblyName System.Security;"+
  "$e=[Text.Encoding]::UTF8.GetBytes('"+entropy+"');$i=[Console]::In.ReadToEnd();";
 // PowerShell can start slowly on a busy computer: allow 2 minutes and retry once after a timeout.
 const start=()=>spawnSync(exe,['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(prelude+script,'utf16le').toString('base64')],
  {input,encoding:'utf8',windowsHide:true,timeout:120000,maxBuffer:65536});
 let result=start();
 if(result.error?.code==='ETIMEDOUT')result=start();
 // Exit code 3: the blob could not be decrypted for this user. It is not a token, and not a store failure.
 if(result.status===3&&!result.error)return null;
 if(result.error||result.status!==0){
  const e=Error('Windows protected storage could not be used for the team token.');
  e.code='secure_store';
  throw e;
 }
 return result.stdout.trim();
}
function store({file,platform=process.platform}){
 return {
  save(token){
   unsupported(platform);
   if(typeof token!=='string'||!/^[\x21-\x7e]{8,512}$/.test(token))throw Error('Enter the member token exactly as issued.');
   const blob=powershell("[Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($i),$e,'CurrentUser')))",token);
   if(!/^[A-Za-z0-9+/=]+$/.test(blob))throw Error('Windows protected storage returned an unexpected value.');
   fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
   const tmp=file+'.'+randomUUID()+'.tmp';
   try{fs.writeFileSync(tmp,blob,{flag:'wx',mode:0o600});fs.renameSync(tmp,file)}
   finally{try{fs.unlinkSync(tmp)}catch{}}
  },
  // The token, or null when none is saved or it cannot be decrypted (for example another user's file).
  read(){
   unsupported(platform);
   let blob;
   try{
    const stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.size>maxBlob)return null;
    blob=fs.readFileSync(file,'utf8').trim();
   }catch{return null}
   if(!/^[A-Za-z0-9+/=]+$/.test(blob))return null;
   const token=powershell("try{$p=[Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($i),$e,'CurrentUser')}catch{exit 3};[Console]::Out.Write([Text.Encoding]::UTF8.GetString($p))",blob);
   return token||null;
  },
  clear(){try{fs.unlinkSync(file)}catch(e){if(e.code!=='ENOENT')throw e}},
 };
}
module.exports={store};
