using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using System.Windows.Automation;
class IdentityProbe {
 [StructLayout(LayoutKind.Sequential)] struct Key{public Guid fmtid;public uint pid;public Key(uint p){fmtid=new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");pid=p;}}
 [StructLayout(LayoutKind.Explicit,Size=24)] struct Value{[FieldOffset(0)]public ushort type;[FieldOffset(8)]public IntPtr text;}
 [ComImport,Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface Store{
  [PreserveSig]int GetCount(out uint count);[PreserveSig]int GetAt(uint i,out Key key);[PreserveSig]int GetValue(ref Key key,out Value value);[PreserveSig]int SetValue(ref Key key,ref Value value);[PreserveSig]int Commit();
 }
 [DllImport("shell32.dll")] static extern int SHGetPropertyStoreForWindow(IntPtr hwnd,ref Guid iid,[MarshalAs(UnmanagedType.Interface)]out Store store);
 [DllImport("ole32.dll")] static extern int PropVariantClear(ref Value value);
 [DllImport("user32.dll",EntryPoint="GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr(IntPtr hwnd,int index);
 [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd,uint command);
 [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr hwnd,uint message,IntPtr w,IntPtr l,uint flags,uint timeout,out IntPtr result);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr FindWindow(string cls,string title);
 static string Read(Store store,uint pid){var key=new Key(pid);Value value;int hr=store.GetValue(ref key,out value);try{return hr==0&&value.type==31&&value.text!=IntPtr.Zero?Marshal.PtrToStringUni(value.text):null;}finally{PropVariantClear(ref value);}}
 [STAThread] static int Main(string[] args){try{long id;if(args.Length!=1||!long.TryParse(args[0],out id))return 2;var hwnd=new IntPtr(id);Guid iid=new Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99");Store store;int hr=SHGetPropertyStoreForWindow(hwnd,ref iid,out store);if(hr!=0)return 3;var properties=new Dictionary<string,string>();try{properties["appId"]=Read(store,5);properties["relaunchCommand"]=Read(store,2);properties["relaunchIconResource"]=Read(store,3);properties["relaunchDisplayName"]=Read(store,4);}finally{Marshal.ReleaseComObject(store);}
  long styles=GetWindowLongPtr(hwnd,-20).ToInt64();IntPtr big,small;SendMessageTimeout(hwnd,0x7f,new IntPtr(1),IntPtr.Zero,2,300,out big);SendMessageTimeout(hwnd,0x7f,IntPtr.Zero,IntPtr.Zero,2,300,out small);
  string taskbarName=null,automationError=null;object rect=null;try{var bar=FindWindow("Shell_TrayWnd",null);if(bar!=IntPtr.Zero){var root=AutomationElement.FromHandle(bar);var buttons=root.FindAll(TreeScope.Descendants,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Button));foreach(AutomationElement button in buttons){string name=button.Current.Name;if(name.StartsWith("Pacer Strip",StringComparison.OrdinalIgnoreCase)){taskbarName=name;var r=button.Current.BoundingRectangle;rect=new{x=r.X,y=r.Y,width=r.Width,height=r.Height};break;}}}}catch(Exception e){automationError=e.GetType().Name;}
  Console.WriteLine(new JavaScriptSerializer().Serialize(new{handle=args[0],properties=properties,visible=IsWindowVisible(hwnd),extendedAppWindow=(styles&0x40000)!=0,extendedToolWindow=(styles&0x80)!=0,noOwner=GetWindow(hwnd,4)==IntPtr.Zero,bigWindowIconSet=big!=IntPtr.Zero,smallWindowIconSet=small!=IntPtr.Zero,taskbarEntryFound=taskbarName!=null,taskbarEntryName=taskbarName,taskbarEntryRect=rect,automationError=automationError}));return 0;
 }catch(Exception e){Console.Error.WriteLine(e.GetType().Name+": "+e.Message);return 1;}}
}
