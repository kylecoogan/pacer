using System;using System.Diagnostics;using System.Runtime.InteropServices;using System.Threading;
class HoverWatch{
 [StructLayout(LayoutKind.Sequential)]struct Point{public int x,y;}
 [DllImport("user32.dll")]static extern bool GetCursorPos(out Point point);
 [DllImport("user32.dll")]static extern IntPtr WindowFromPoint(Point point);
 [DllImport("user32.dll")]static extern IntPtr GetAncestor(IntPtr hwnd,uint flags);
 [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
 static int Main(string[]args){try{int owner=int.Parse(args[0]);var process=Process.GetProcessById(owner);if(!String.Equals(process.MainModule.FileName,args[1],StringComparison.OrdinalIgnoreCase))return 2;bool? previous=null;while(!process.HasExited){Point point;GetCursorPos(out point);uint pid;var hwnd=GetAncestor(WindowFromPoint(point),2);GetWindowThreadProcessId(hwnd,out pid);bool inside=pid==(uint)owner;if(previous!=inside){Console.WriteLine(inside?"inside":"outside");Console.Out.Flush();previous=inside;}Thread.Sleep(80);process.Refresh();}return 0;}catch{return 1;}}
}
