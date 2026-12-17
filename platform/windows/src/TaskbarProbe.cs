using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
// Supported read-only Windows geometry and hit-testing APIs. No window text is read.
class TaskbarProbe {
 [StructLayout(LayoutKind.Sequential)] struct Rect { public int left,top,right,bottom; }
 [StructLayout(LayoutKind.Sequential)] struct Point { public int x,y; public Point(int px,int py){x=px;y=py;} }
 [StructLayout(LayoutKind.Sequential)] struct AppBarData { public uint cbSize; public IntPtr hwnd; public uint callback,edge; public Rect rect; public IntPtr param; }
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr FindWindow(string cls,string title);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent,IntPtr after,string cls,string title);
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd,out Rect rect);
 [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd,uint attribute,out Rect rect,int size);
 [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr hwnd);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
 [DllImport("shell32.dll")] static extern UIntPtr SHAppBarMessage(uint message,ref AppBarData data);
 [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
 [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd,uint flags);
 static object Box(Rect r){return new{x=r.left,y=r.top,width=r.right-r.left,height=r.bottom-r.top};}
 static object Bar(IntPtr hwnd,string kind){Rect r;if(hwnd==IntPtr.Zero||!GetWindowRect(hwnd,out r))return null;uint dpi=GetDpiForWindow(hwnd);return new{handle=hwnd.ToInt64().ToString(),kind=kind,rect=Box(r),dpi=dpi,visible=IsWindowVisible(hwnd)};}
 static int Main(string[] args){try{var bars=new List<object>();IntPtr primary=FindWindow("Shell_TrayWnd",null);var p=Bar(primary,"primary");if(p!=null)bars.Add(p);IntPtr secondary=IntPtr.Zero;for(int i=0;i<16;i++){secondary=FindWindowEx(IntPtr.Zero,secondary,"Shell_SecondaryTrayWnd",null);if(secondary==IntPtr.Zero)break;var b=Bar(secondary,"secondary");if(b!=null)bars.Add(b);}
  var data=new AppBarData();data.cbSize=(uint)Marshal.SizeOf(typeof(AppBarData));bool appBar=SHAppBarMessage(5,ref data).ToUInt64()!=0;
  object inspection=null;
  if(args.Length==2&&args[0]=="--inspect"){long raw;if(!long.TryParse(args[1],out raw)||raw<=0)return 2;IntPtr hwnd=new IntPtr(raw);Rect r;if(!GetWindowRect(hwnd,out r))return 3;Rect visual;bool visualOk=DwmGetWindowAttribute(hwnd,9,out visual,Marshal.SizeOf(typeof(Rect)))==0;Rect hitRect=visualOk?visual:r;var hits=new List<object>();for(int i=1;i<=5;i++){var point=new Point(hitRect.left+(hitRect.right-hitRect.left)*i/6,hitRect.top+(hitRect.bottom-hitRect.top)/2);IntPtr hit=WindowFromPoint(point),ancestor=GetAncestor(hit,2);hits.Add(new{x=point.x,y=point.y,ownedWindowOnTop=hit==hwnd||ancestor==hwnd,taskbarOwnsHit=primary!=IntPtr.Zero&&(hit==primary||ancestor==primary)});}inspection=new{handle=raw.ToString(),rect=Box(r),visibleRect=visualOk?Box(visual):null,dpi=GetDpiForWindow(hwnd),visible=IsWindowVisible(hwnd),hitTests=hits};}
  Console.WriteLine(new JavaScriptSerializer().Serialize(new{bars=bars,appBarPosition=appBar?Box(data.rect):null,appBarEdge=appBar?(object)data.edge:null,inspection=inspection}));return 0;
 }catch(Exception e){Console.Error.WriteLine(e.GetType().Name);return 1;}}
}
