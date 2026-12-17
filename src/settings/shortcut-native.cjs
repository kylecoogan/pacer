'use strict';
const {execFile}=require('node:child_process');
const path=require('node:path');
const {normalize}=require('./shortcuts.cjs');
const macCodes={
 A:0,S:1,D:2,F:3,H:4,G:5,Z:6,X:7,C:8,V:9,B:11,Q:12,W:13,E:14,R:15,Y:16,T:17,
 1:18,2:19,3:20,4:21,6:22,5:23,9:25,7:26,8:28,0:29,O:31,U:32,I:34,P:35,L:37,
 J:38,K:40,N:45,M:46,Space:49,Command:[54,55],Shift:[56,60],Alt:[58,61],Control:[59,62],
 F1:122,F2:120,F3:99,F4:118,F5:96,F6:97,F7:98,F8:100,F9:101,F10:109,
 F11:103,F12:111,F13:105,F14:107,F15:113,F16:106,F17:64,F18:79,F19:80,F20:90,
 '\\':42,'[':33,']':30
};
// Windows virtual keys (VK_OEM_5, VK_OEM_4, VK_OEM_6), not character codes.
const windowsMarks={'\\':220,'[':219,']':221};
function codes(input,mac){
 const value=normalize(input,mac);
 if(!value)throw Error('A recorded shortcut is required.');
 return value.split('+').map(key=>{
  if(mac)return [].concat(macCodes[key]);
  if(Object.hasOwn(windowsMarks,key))return windowsMarks[key];
  if(key.length===1)return key.charCodeAt(0);
  if(key.startsWith('F'))return 111+Number(key.slice(1));
  return {Control:17,Shift:16,Alt:18,Space:32}[key];
 });
}
function watch(binding,onRelease){
 const mac=process.platform==='darwin',keys=codes(binding,mac);
 const file=mac?'/usr/bin/osascript':path.join(__dirname,'..','ShortcutRelease.exe');
 const args=mac?['-l','JavaScript',path.join(__dirname,'shortcut-release.js'),JSON.stringify(keys)]:
  [String(process.pid),...keys.map(String)];
 let active=true;
 const child=execFile(file,args,{windowsHide:true,maxBuffer:1024},err=>{if(active){active=false;onRelease(!!err)}});
 return ()=>{if(active){active=false;child.kill()}};
}
module.exports={codes,watch};
