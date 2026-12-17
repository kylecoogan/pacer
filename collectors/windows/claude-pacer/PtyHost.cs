using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Runtime.InteropServices;
// Hidden ConPTY host for the existing official CLI. No credential or account-store access.
class PtyHost {
 [StructLayout(LayoutKind.Sequential)] struct Coord {public short X,Y;public Coord(short x,short y){X=x;Y=y;}}
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] struct StartupInfo {public int cb;public string reserved,desktop,title;public int x,y,xSize,ySize,xChars,yChars,fillAttribute,flags;public short showWindow,reserved2;public IntPtr reservedPointer,stdInput,stdOutput,stdError;}
 [StructLayout(LayoutKind.Sequential)] struct StartupInfoEx {public StartupInfo startup;public IntPtr attributes;}
 [StructLayout(LayoutKind.Sequential)] struct ProcessInfo {public IntPtr process,thread;public int processId,threadId;}
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool CreatePipe(out IntPtr read,out IntPtr write,IntPtr attrs,int size);
 [DllImport("kernel32.dll")] static extern int CreatePseudoConsole(Coord size,IntPtr input,IntPtr output,uint flags,out IntPtr console);
 [DllImport("kernel32.dll")] static extern void ClosePseudoConsole(IntPtr console);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,int flags,ref IntPtr size);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr list,uint flags,IntPtr attribute,IntPtr value,IntPtr size,IntPtr previous,IntPtr returned);
 [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool CreateProcess(string application,StringBuilder command,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string cwd,ref StartupInfoEx startup,out ProcessInfo info);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool ReadFile(IntPtr file,byte[] buffer,uint count,out uint read,IntPtr overlapped);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool WriteFile(IntPtr file,byte[] buffer,uint count,out uint written,IntPtr overlapped);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
 [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr process,uint code);
 static string Quote(string s){return "\""+s.Replace("\"","")+"\"";}
 static int Main(string[] args){
  if((args.Length!=3&&!(args.Length==4&&args[3]=="--version"))||!File.Exists(args[0])||!args[0].EndsWith("claude.exe",StringComparison.OrdinalIgnoreCase))return 2;
  IntPtr inputRead,inputWrite,outputRead,outputWrite,console,attributes=IntPtr.Zero;ProcessInfo process=new ProcessInfo();
  if(!CreatePipe(out inputRead,out inputWrite,IntPtr.Zero,0)||!CreatePipe(out outputRead,out outputWrite,IntPtr.Zero,0))return 3;
  if(CreatePseudoConsole(new Coord(200,80),inputRead,outputWrite,0,out console)!=0)return 4;
  try{
   IntPtr size=IntPtr.Zero;InitializeProcThreadAttributeList(IntPtr.Zero,1,0,ref size);attributes=Marshal.AllocHGlobal(size);
   if(!InitializeProcThreadAttributeList(attributes,1,0,ref size)||!UpdateProcThreadAttribute(attributes,0,(IntPtr)0x00020016,console,(IntPtr)IntPtr.Size,IntPtr.Zero,IntPtr.Zero))return 5;
   var startup=new StartupInfoEx();startup.startup.cb=Marshal.SizeOf(typeof(StartupInfoEx));startup.startup.flags=0x100;startup.attributes=attributes;
   // Arguments are fixed: no inference prompt, tools disabled, only session-local settings.
   string command=Quote(args[0])+" --restricted --settings "+Quote(args[1])+" --strict-mcp-config --mcp-config "+Quote(args[2])+" --tools \"\" --disallowedTools \"mcp__*\" --permission-mode plan --no-chrome --ax-screen-reader";
   if(args.Length==4)command=Quote(args[0])+" --version";
   string workspace=Directory.GetParent(AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar)).FullName;
   if(!CreateProcess(args[0],new StringBuilder(command),IntPtr.Zero,IntPtr.Zero,false,0x00080000,IntPtr.Zero,workspace,ref startup,out process))return 6;
   CloseHandle(inputRead);CloseHandle(outputWrite);
   CloseHandle(process.thread);
   var output=Console.OpenStandardOutput();
   var reader=new Thread(delegate(){byte[] buffer=new byte[8192];uint count;while(ReadFile(outputRead,buffer,(uint)buffer.Length,out count,IntPtr.Zero)&&count>0){output.Write(buffer,0,(int)count);output.Flush();}});reader.IsBackground=true;reader.Start();
   // Parent sends only /usage, refresh r, Esc and exit controls. No model prompts are accepted.
   string line;while((line=Console.ReadLine())!=null){byte[] data;if(line=="usage")data=Encoding.UTF8.GetBytes("/usage\r");else if(line=="refresh")data=Encoding.UTF8.GetBytes("r");else if(line=="cursor-report")data=Encoding.UTF8.GetBytes("\x1b[1;1R");else if(line=="escape")data=new byte[]{27};else if(line=="stop")break;else continue;uint written;WriteFile(inputWrite,data,(uint)data.Length,out written,IntPtr.Zero);}
  }catch{return 7;}finally{if(process.process!=IntPtr.Zero){TerminateProcess(process.process,0);CloseHandle(process.process);}ClosePseudoConsole(console);CloseHandle(inputWrite);CloseHandle(outputRead);if(attributes!=IntPtr.Zero){DeleteProcThreadAttributeList(attributes);Marshal.FreeHGlobal(attributes);}}
  return 0;
 }
}
