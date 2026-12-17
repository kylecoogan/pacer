using System;using System.Runtime.InteropServices;using System.Threading;using System.Web.Script.Serialization;
class DynamicResizeProbe {
 [StructLayout(LayoutKind.Sequential)]struct Rect{public int left,top,right,bottom;}
 [StructLayout(LayoutKind.Sequential)]struct Point{public int x,y;public Point(int a,int b){x=a;y=b;}}
 [StructLayout(LayoutKind.Sequential)]struct Mouse{public int x,y;public uint data,flags,time;public IntPtr extra;}
 [StructLayout(LayoutKind.Explicit)]struct Union{[FieldOffset(0)]public Mouse mouse;}
 [StructLayout(LayoutKind.Sequential)]struct Input{public uint type;public Union input;}
 [DllImport("user32.dll")]static extern bool GetWindowRect(IntPtr hwnd,out Rect rect);
 [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
 [DllImport("user32.dll")]static extern uint GetDpiForWindow(IntPtr hwnd);
 [DllImport("user32.dll")]static extern bool IsWindowVisible(IntPtr hwnd);
 [DllImport("user32.dll")]static extern IntPtr WindowFromPoint(Point point);
 [DllImport("user32.dll")]static extern IntPtr GetAncestor(IntPtr hwnd,uint flags);
 [DllImport("user32.dll")]static extern bool GetCursorPos(out Point point);
 [DllImport("user32.dll")]static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")]static extern uint SendInput(uint count,Input[] inputs,int size);
 [DllImport("user32.dll")]static extern IntPtr SendMessageTimeout(IntPtr hwnd,uint msg,IntPtr w,IntPtr l,uint flags,uint timeout,out IntPtr result);
 static int Hit(IntPtr hwnd,int x,int y){IntPtr result;long packed=(ushort)x|((long)(ushort)y<<16);SendMessageTimeout(hwnd,0x84,IntPtr.Zero,new IntPtr(packed),2,500,out result);return result.ToInt32();}
 static void MouseFlag(uint flag){var input=new Input();input.input.mouse.flags=flag;if(SendInput(1,new[]{input},Marshal.SizeOf(typeof(Input)))!=1)throw new Exception("Owned mouse input failed");}
 [STAThread]static int Main(string[] args){bool down=false,moved=false;Point original=new Point();GetCursorPos(out original);try{
  if(args.Length!=5)throw new Exception("Expected owned handle, PID, edge and two bounded deltas");IntPtr hwnd=new IntPtr(long.Parse(args[0]));uint pid;GetWindowThreadProcessId(hwnd,out pid);if(pid!=uint.Parse(args[1])||!IsWindowVisible(hwnd))throw new Exception("Owned visible window mismatch");string edge=args[2];int expected=edge=="right"?11:edge=="bottom"?15:edge=="bottomright"?17:0;if(expected==0)throw new Exception("Unsupported owned resize edge");double scale=GetDpiForWindow(hwnd)/96.0;int dx=(int)Math.Round(int.Parse(args[3])*scale),dy=(int)Math.Round(int.Parse(args[4])*scale);if(Math.Abs(dx)>800||Math.Abs(dy)>800)throw new Exception("Resize delta exceeds bounded test");Rect before;if(!GetWindowRect(hwnd,out before))throw new Exception("Own bounds unavailable");Point point=new Point();bool found=false;
  for(int inset=1;inset<=16;inset++){int x=edge=="bottom"?(before.left+before.right)/2:before.right-inset,y=edge=="right"?(before.top+before.bottom)/2:before.bottom-inset;if(Hit(hwnd,x,y)==expected&&GetAncestor(WindowFromPoint(new Point(x,y)),2)==hwnd){point=new Point(x,y);found=true;break;}}
  if(!found)throw new Exception("Native owned resize border is unavailable or covered; no input sent");if(!SetCursorPos(point.x,point.y))throw new Exception("Cursor positioning failed");moved=true;MouseFlag(2);down=true;Thread.Sleep(60);for(int step=1;step<=6;step++){SetCursorPos(point.x+dx*step/6,point.y+dy*step/6);Thread.Sleep(35);}MouseFlag(4);down=false;Thread.Sleep(350);Rect after;GetWindowRect(hwnd,out after);Console.WriteLine(new JavaScriptSerializer().Serialize(new{edge=edge,dpi=GetDpiForWindow(hwnd),before=new{x=before.left,y=before.top,width=before.right-before.left,height=before.bottom-before.top},after=new{x=after.left,y=after.top,width=after.right-after.left,height=after.bottom-after.top},nativeBorderHit=expected}));return 0;
 }catch(Exception e){Console.Error.WriteLine(e.Message);return 1;}finally{if(down)try{MouseFlag(4);}catch{}if(moved)SetCursorPos(original.x,original.y);}}
}
