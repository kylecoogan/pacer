// Read-only, no foreground activation or keyboard simulation. Output is a
// bounded numeric projection of one named group in the packaged desktop app.
using System;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Automation;

internal static class ClaudeDuetRead {
 const string Family="Claude_pzs8sxrjxfjjc";
 [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,ExactSpelling=true)]
 static extern int GetPackageFamilyName(IntPtr process, ref uint length, StringBuilder family);
 static bool IsDesktop(int pid) {
  IntPtr handle=OpenProcess(0x1000,false,pid);
  if(handle==IntPtr.Zero)return false;
  try {
   uint size=128;
   StringBuilder family=new StringBuilder((int)size);
   return GetPackageFamilyName(handle,ref size,family)==0 && family.ToString()==Family;
  }finally{CloseHandle(handle);}
 }
 static AutomationElementCollection Match(AutomationElement root,ControlType type,string name) {
  return root.FindAll(TreeScope.Descendants,new AndCondition(
   new PropertyCondition(AutomationElement.ControlTypeProperty,type),
   new PropertyCondition(AutomationElement.NameProperty,name)));
 }
 static readonly Regex Amount=new Regex(@"^\$([0-9]{1,3}(?:\.[0-9]{1,2})?)\s*/\s*\$([0-9]{1,3}(?:\.[0-9]{1,2})?)\s+used$",RegexOptions.CultureInvariant);
 static readonly Regex Reset=new Regex(@"^Resets\s+(Sun|Mon|Tue|Wed|Thu|Fri|Sat)\s+(1[0-2]|0?[1-9]):([0-5][0-9])\s*(AM|PM)$",RegexOptions.CultureInvariant|RegexOptions.IgnoreCase);
 static string ReadValues(string[] labels) {
  int used=-1,limit=-1,day=-1,hour=-1,minute=-1;
  bool title=false;
  foreach(string label in labels){
   if(label=="Claude Duet credit"){if(title)return "unknown";title=true;}
   Match money=Amount.Match(label);
   if(money.Success){
    if(used!=-1)return "unknown";
    used=(int)(Decimal.Parse(money.Groups[1].Value,CultureInfo.InvariantCulture)*100);
    limit=(int)(Decimal.Parse(money.Groups[2].Value,CultureInfo.InvariantCulture)*100);
   }
   Match clock=Reset.Match(label);
   if(clock.Success){
    if(day!=-1)return "unknown";
    day=Array.IndexOf(new string[]{"sun","mon","tue","wed","thu","fri","sat"},clock.Groups[1].Value.ToLowerInvariant());
    hour=int.Parse(clock.Groups[2].Value)%12+(clock.Groups[4].Value.ToUpperInvariant()=="PM"?12:0);
    minute=int.Parse(clock.Groups[3].Value);
   }
  }
  if(!title||day<0||used<0||limit<=0||limit>50000||used>limit)return "unknown";
  return String.Format(CultureInfo.InvariantCulture,"read {0} {1} {2} {3} {4}",used,limit,day,hour,minute);
 }
 static string Inspect(AutomationElement app) {
  AutomationElementCollection settings=Match(app,ControlType.Window,"Settings");
  if(settings.Count!=1)return "closed";
  AutomationElement panel=settings[0];
  if(Match(panel,ControlType.Button,"Usage").Count!=1||Match(panel,ControlType.Text,"Your usage").Count!=1)return "closed";
  AutomationElementCollection blocks=Match(panel,ControlType.Group,"Claude Duet credit");
  if(blocks.Count==0)return Match(panel,ControlType.Text,"Usage credits").Count==1?"absent":"unknown";
  if(blocks.Count!=1||Match(blocks[0],ControlType.ProgressBar,"Claude Duet credit").Count!=1)return "unknown";
  AutomationElementCollection values=blocks[0].FindAll(TreeScope.Descendants,new PropertyCondition(AutomationElement.ControlTypeProperty,ControlType.Text));
  if(values.Count>40)return "unknown";
  string[] labels=new string[values.Count];
  for(int i=0;i<values.Count;i++)labels[i]=values[i].Current.Name.Trim();
  return ReadValues(labels);
 }
 static string Read() {
  string result="closed";
  foreach(Process p in Process.GetProcessesByName("claude")){
   using(p){
    if(p.MainWindowHandle==IntPtr.Zero||!IsDesktop(p.Id))continue;
    var app=AutomationElement.FromHandle(p.MainWindowHandle);
    if(app.Current.ProcessId!=p.Id)continue;
    string answer=Inspect(app);
    if(answer=="closed")continue;
    if(result!="closed")return "unknown";
    result=answer;
   }
  }
  return result;
 }
 static int Main(string[] args) {
  if(args.Length==1&&args[0]=="--test"){
   string[] fixture={"Claude Duet credit","Resets Sat 4:00 AM","$32.10 / $500 used","Extra text"};
   if(ReadValues(fixture)!="read 3210 50000 6 4 0")return 1;
   fixture[2]="$501 / $500 used";if(ReadValues(fixture)!="unknown")return 2;
   fixture[2]="$0 / $500 used";fixture[0]="Usage credits";if(ReadValues(fixture)!="unknown")return 3;
   fixture[0]="Claude Duet credit";fixture[3]="Resets Mon 12:00 PM";if(ReadValues(fixture)!="unknown")return 4;
   fixture[3]="$0 / $500 used";if(ReadValues(fixture)!="unknown")return 5;
   return 0;
  }
  if(args.Length!=0||!Console.IsOutputRedirected)return 2;
  try{Console.WriteLine(Read());}catch{Console.WriteLine("unknown");}
  return 0;
 }
}
