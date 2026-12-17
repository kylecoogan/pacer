using System;using System.Runtime.InteropServices;using System.Web.Script.Serialization;
class HoverProbe{
 [StructLayout(LayoutKind.Sequential)]struct Point{public int x,y;public Point(int a,int b){x=a;y=b;}}
 [StructLayout(LayoutKind.Sequential)]struct Rect{public int left,top,right,bottom;}
 [DllImport("user32.dll")]static extern bool GetCursorPos(out Point point);
 [DllImport("user32.dll")]static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr hwnd);
 [DllImport("user32.dll")]static extern bool GetWindowRect(IntPtr hwnd,out Rect rect);
 [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
 [DllImport("user32.dll")]static extern IntPtr WindowFromPoint(Point point);
 [DllImport("user32.dll")]static extern IntPtr GetAncestor(IntPtr hwnd,uint flags);
 static int Main(string[]args){try{IntPtr hwnd=new IntPtr(long.Parse(args[0]));uint pid;GetWindowThreadProcessId(hwnd,out pid);if(pid!=uint.Parse(args[1])||!IsWindowVisible(hwnd))throw new Exception("Owned visible Pacer window mismatch");Point before;GetCursorPos(out before);if(args.Length>2){int x=int.Parse(args[2]),y=int.Parse(args[3]);Rect r;GetWindowRect(hwnd,out r);uint hitPid;GetWindowThreadProcessId(GetAncestor(WindowFromPoint(new Point(x,y)),2),out hitPid);if(x>=r.left&&x<r.right&&y>=r.top&&y<r.bottom&&hitPid!=pid)throw new Exception("Owned hover target is covered; no cursor movement sent");if(!SetCursorPos(x,y))throw new Exception("Cursor move failed");}Point after;GetCursorPos(out after);Console.WriteLine(new JavaScriptSerializer().Serialize(new{before=new{x=before.x,y=before.y},after=new{x=after.x,y=after.y}}));return 0;}catch(Exception e){Console.Error.WriteLine(e.Message);return 1;}}
}
