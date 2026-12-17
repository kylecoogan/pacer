// Writes an existing .ico file into an executable that this project owns.
// It copies every image as is and never draws artwork.
using System;
using System.IO;
using System.Collections.Generic;
using System.Runtime.InteropServices;
class IconTools {
 delegate bool NameProc(IntPtr module,IntPtr type,IntPtr name,IntPtr param);
 delegate bool LangProc(IntPtr module,IntPtr type,IntPtr name,ushort lang,IntPtr param);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] static extern IntPtr LoadLibraryEx(string file,IntPtr ignored,uint flags);
 [DllImport("kernel32.dll")] static extern bool FreeLibrary(IntPtr module);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] static extern bool EnumResourceNames(IntPtr module,IntPtr type,NameProc callback,IntPtr param);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] static extern bool EnumResourceLanguages(IntPtr module,IntPtr type,IntPtr name,LangProc callback,IntPtr param);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr BeginUpdateResource(string file,bool delete);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool UpdateResource(IntPtr update,IntPtr type,IntPtr name,ushort language,byte[] data,uint size);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool EndUpdateResource(IntPtr update,bool discard);
 static void Embed(string exe,string ico){byte[] raw=File.ReadAllBytes(ico);int count=BitConverter.ToUInt16(raw,4);var groups=new List<Tuple<int,ushort>>();IntPtr module=LoadLibraryEx(exe,IntPtr.Zero,2);if(module==IntPtr.Zero)throw new Exception("Cannot inspect owned executable resources.");NameProc names=(m,t,n,p)=>{if(n.ToInt64()>65535)throw new Exception("Unsupported named icon resource.");LangProc langs=(lm,lt,ln,l,lp)=>{groups.Add(Tuple.Create(n.ToInt32(),l));return true;};EnumResourceLanguages(m,t,n,langs,IntPtr.Zero);GC.KeepAlive(langs);return true;};EnumResourceNames(module,new IntPtr(14),names,IntPtr.Zero);GC.KeepAlive(names);FreeLibrary(module);if(groups.Count==0)groups.Add(Tuple.Create(1,(ushort)1033));
  var group=new MemoryStream();using(var writer=new BinaryWriter(group,trueEncoding(),true)){writer.Write((ushort)0);writer.Write((ushort)1);writer.Write((ushort)count);for(int i=0;i<count;i++){int entry=6+i*16;writer.Write(raw,entry,12);writer.Write((ushort)(60000+i));}}
  IntPtr update=BeginUpdateResource(exe,false);if(update==IntPtr.Zero)throw new Exception("Cannot update owned executable icon.");bool committed=false;try{foreach(var pair in groups){for(int i=0;i<count;i++){int entry=6+i*16,length=BitConverter.ToInt32(raw,entry+8),offset=BitConverter.ToInt32(raw,entry+12);byte[] image=new byte[length];Array.Copy(raw,offset,image,0,length);if(!UpdateResource(update,new IntPtr(3),new IntPtr(60000+i),pair.Item2,image,(uint)length))throw new Exception("Icon resource update failed.");}byte[] bytes=group.ToArray();if(!UpdateResource(update,new IntPtr(14),new IntPtr(pair.Item1),pair.Item2,bytes,(uint)bytes.Length))throw new Exception("Icon group update failed.");}if(!EndUpdateResource(update,false))throw new Exception("Icon commit failed.");committed=true;}finally{if(!committed)EndUpdateResource(update,true);}}
 static System.Text.Encoding trueEncoding(){return System.Text.Encoding.UTF8;}
 static int Main(string[] args){try{if(args.Length==3&&args[0]=="embed")Embed(args[1],args[2]);else return 2;return 0;}catch(Exception e){Console.Error.WriteLine(e.Message);return 1;}}
}
