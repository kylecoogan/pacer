// Test fixture only. Injects real key events, so never run it by hand. Sends just the two high function keys registered by
// shortcut-native-qa.cjs. Always releases the key before exiting.
using System;
using System.Runtime.InteropServices;
using System.Threading;
class ShortcutKeysTest {
 [DllImport("user32.dll")] static extern void keybd_event(byte vk,byte scan,uint flags,UIntPtr extra);
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 static void Stroke(byte key,int duration){
  try{keybd_event(key,0,0,UIntPtr.Zero);Thread.Sleep(duration);}
  finally{keybd_event(key,0,2,UIntPtr.Zero);}
 }
 static int Main(string[] args){
  if(args.Length!=1)return 2;
  if(args[0]=="hold"){
   var prior=GetForegroundWindow();
   Stroke(134,1150);
   Console.WriteLine(prior==GetForegroundWindow()?"same":"changed");return 0;
  }
  if(args[0]=="toggle"){Stroke(135,170);return 0;}
  if(args[0]=="tap"){Stroke(134,35);return 0;}
  return 2;
 }
}
