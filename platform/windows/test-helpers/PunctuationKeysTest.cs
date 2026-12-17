// Test fixture only, used by punctuation-native-qa.cjs. It sends \ [ or ] only
// while the isolated test window has focus, so no other app can receive them.
// PunctuationKeysTest.exe free
// PunctuationKeysTest.exe (claimed|type) ownerPid virtualKey modifiers milliseconds
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;
class PunctuationKeysTest {
 [DllImport("user32.dll")] static extern void keybd_event(byte vk,byte scan,uint flags,UIntPtr extra);
 [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code,uint type);
 [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window,out uint pid);
 [DllImport("user32.dll",SetLastError=true)] static extern bool RegisterHotKey(IntPtr window,int id,uint modifiers,uint key);
 [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr window,int id);
 static bool Claimed(uint modifiers,uint key){
  if(RegisterHotKey(IntPtr.Zero,1,modifiers,key)){UnregisterHotKey(IntPtr.Zero,1);return false;}
  return Marshal.GetLastWin32Error()==1409;
 }
 static void Send(byte key,bool up){keybd_event(key,(byte)MapVirtualKey(key,0),up?2u:0u,UIntPtr.Zero);}
 static int Refuse(string why){Console.Error.WriteLine(why);return 3;}
 static int Main(string[] args){
  if(args.Length==1&&args[0]=="free"){
   foreach(uint key in new uint[]{219,220,221})foreach(uint m in new uint[]{0,1,2,3,4})
    if(Claimed(m,key))return Refuse("Still claimed: modifiers "+m+", key "+key);
   Console.WriteLine("free");return 0;
  }
  uint owner,modifiers,pid;byte vk;int ms;
  if(args.Length!=5||(args[0]!="claimed"&&args[0]!="type")||!uint.TryParse(args[1],out owner)||!byte.TryParse(args[2],out vk)||
   !uint.TryParse(args[3],out modifiers)||!int.TryParse(args[4],out ms)||vk<219||vk>221||modifiers>7||ms<0||ms>2000)return 2;
  var keys=new List<byte>();
  if((modifiers&2)!=0)keys.Add(17);
  if((modifiers&1)!=0)keys.Add(18);
  if((modifiers&4)!=0)keys.Add(16);
  keys.Add(vk);
  foreach(int key in new int[]{16,17,18,91,92,219,220,221})if((GetAsyncKeyState(key)&0x8000)!=0)return Refuse("A real key is held. Nothing sent.");
  if(args[0]=="claimed"&&!Claimed(modifiers,vk))return Refuse("The chord is not registered. Nothing sent.");
  GetWindowThreadProcessId(GetForegroundWindow(),out pid);
  if(pid!=owner)return Refuse("The test window is not focused. Nothing sent.");
  int sent=0;
  try{foreach(byte key in keys){Send(key,false);sent++;}Thread.Sleep(ms);}
  finally{while(sent>0)Send(keys[--sent],true);}
  Console.WriteLine("sent");return 0;
 }
}
