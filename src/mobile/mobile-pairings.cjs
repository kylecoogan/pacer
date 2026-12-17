'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const hash=token=>crypto.createHash('sha256').update(token).digest('hex');
class Pairings {
 constructor({file=null,io=fs,now=Date.now}={}){this.file=file;this.io=io;this.now=now;this.devices=[];this.network=null;this.error=null;this.writable=true;this.lastSave=0;if(file)this.load();}
 load(){try{const raw=JSON.parse(this.io.readFileSync(this.file,'utf8'));if(raw.version!==1||!Array.isArray(raw.devices)||raw.devices.length>8||raw.devices.some(d=>!/^[a-f0-9]{16}$/.test(d.id)||!/^[a-f0-9]{64}$/.test(d.hash)||!Number.isFinite(d.createdAt)||!Number.isFinite(d.lastSeenAt)||!['Phone','iPad','Browser'].includes(d.label)))throw Error('Invalid pairing store');this.devices=raw.devices.map(({id,hash,label,createdAt,lastSeenAt,controlFor,pairedOn})=>({
   id,hash,label,createdAt,lastSeenAt,
   ...(/^[a-f0-9]{64}$/.test(controlFor)&&typeof controlFor==='string'?{controlFor}:{}),
   ...(/^[a-f0-9]{64}$/.test(pairedOn)&&typeof pairedOn==='string'?{pairedOn}:{})
  }));const n=raw.network;if(n&&typeof n.address==='string'&&Number.isInteger(n.port)&&n.port>0&&n.port<=65535)this.network={address:n.address,port:n.port};}catch(e){if(e.code!=='ENOENT'){this.error='Paired-device storage could not be read. The existing file is preserved.';this.writable=false;}}}
 save(){if(!this.writable)return false;if(!this.file){this.lastSave=this.now();return true;}try{this.io.mkdirSync(path.dirname(this.file),{recursive:true});const temp=this.file+'.next';this.io.writeFileSync(temp,JSON.stringify({version:1,network:this.network,devices:this.devices},null,2),{mode:0o600});this.io.renameSync(temp,this.file);this.lastSave=this.now();this.error=null;return true;}catch{this.error='Paired-device changes could not be saved. Please retry.';return false;}}
 setNetwork(address,port){const old=this.network;this.network={address,port};if(this.save())return true;this.network=old;return false;}
 pair(label='Browser',token=crypto.randomBytes(32).toString('base64url'),origin=null){if(!this.writable||!/^[A-Za-z0-9_-]{43}$/.test(token))return null;const existing=this.authenticate(token);if(existing)return {id:existing.id,token,label:existing.label};if(this.devices.length>=8)return null;const record={id:crypto.randomBytes(8).toString('hex'),hash:hash(token),label:['Phone','iPad'].includes(label)?label:'Browser',createdAt:this.now(),lastSeenAt:this.now(),...(origin?{pairedOn:hash(origin)}:{})};this.devices.push(record);if(!this.save()){this.devices.pop();return null;}return {id:record.id,token,label:record.label};}
 authenticate(token){if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))return null;const supplied=Buffer.from(hash(token),'hex');return this.devices.find(d=>crypto.timingSafeEqual(supplied,Buffer.from(d.hash,'hex')))||null;}
 seen(device){device.lastSeenAt=this.now();if(this.now()-this.lastSave>=300000)this.save();}
 forget(id){const old=this.devices;this.devices=old.filter(d=>d.id!==id);if(old.length===this.devices.length)return false;if(this.save())return true;this.devices=old;return false;}
 permits(device,origin){return !!origin&&!!device?.controlFor&&device.controlFor===hash(origin)&&(!device.pairedOn||device.pairedOn===device.controlFor);}
 setControl(id,enabled,origin){
  const index=this.devices.findIndex(d=>d.id===id);
  if(index<0||typeof enabled!=='boolean'||enabled&&!origin)return false;
  const before=this.devices[index],next={...before};
  if(enabled){
   const key=hash(origin);
   if(before.pairedOn&&before.pairedOn!==key||before.controlFor&&before.controlFor!==key)return false;
   next.controlFor=key;next.pairedOn=key;
  }else delete next.controlFor;
  // Replacing the object invalidates a prior authorization during an upload.
  this.devices[index]=next;
  if(this.save())return true;
  this.devices[index]=before;return false;
 }
 list(origin=null){
  const key=origin&&hash(origin);
  return this.devices.map(({id,label,createdAt,lastSeenAt,controlFor,pairedOn})=>({
   id,label,createdAt,lastSeenAt,control:!!controlFor,canApprove:!!key&&(!pairedOn||key===pairedOn)
  }));
 }
}
module.exports={Pairings};
