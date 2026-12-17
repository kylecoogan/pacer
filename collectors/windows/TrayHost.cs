using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal sealed class TrayHost : ApplicationContext {
 [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr handle);
 readonly NotifyIcon tray=new NotifyIcon();
 readonly System.Windows.Forms.Timer timer=new System.Windows.Forms.Timer();
 readonly HashSet<string> seen=new HashSet<string>();
 readonly JavaScriptSerializer json=new JavaScriptSerializer { MaxJsonLength=8000000 };
 readonly string root=AppDomain.CurrentDomain.BaseDirectory,client="tray-"+Guid.NewGuid();
 Process server; ToolStripMenuItem pauseItem; bool paused,closing; string iconKey="";
 [STAThread] static int Main(string[] args) {
  Application.EnableVisualStyles();
  try {
   using(TrayHost app=new TrayHost()) {
    if(Array.IndexOf(args,"--verify-icons")>=0){app.VerifyIcons();return 0;}
    if(Array.IndexOf(args,"--verify-tooltips")>=0){app.VerifyTooltips();return 0;}
    string codex=FindInstalledRuntime();
    string profile=Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
    for(int i=0;i+1<args.Length;i++){if(args[i]=="--codex")codex=args[++i];else if(args[i]=="--profile")profile=args[++i];}
    app.Start(codex,profile); Application.Run(app);
   }return 0;
  }catch(Exception e){File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"tray-error.local.txt"),e.GetType().Name+": "+e.Message);return 1;}
 }
 static string FindInstalledRuntime(){
  string bin=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"OpenAI","Codex","bin");
  if(!Directory.Exists(bin))return Path.Combine(bin,"codex.exe");
  string latest=null;DateTime newest=DateTime.MinValue;
  foreach(string directory in Directory.GetDirectories(bin)){string candidate=Path.Combine(directory,"codex.exe");if(File.Exists(candidate)&&File.GetLastWriteTimeUtc(candidate)>newest){latest=candidate;newest=File.GetLastWriteTimeUtc(candidate);}}
  return latest??Path.Combine(bin,"codex.exe");
 }
 TrayHost() {
  ContextMenuStrip menu=new ContextMenuStrip();
  menu.Items.Add("Open status",null,delegate { OpenStatus(); });
  menu.Items.Add("Refresh now",null,delegate { Update("refresh"); });
  pauseItem=new ToolStripMenuItem("Pause collection",null,delegate {Update(paused?"resume":"pause");});menu.Items.Add(pauseItem);
  menu.Items.Add(new ToolStripSeparator());menu.Items.Add("Quit",null,delegate { Quit(); });
  tray.ContextMenuStrip=menu;tray.DoubleClick+=delegate {OpenStatus();};
  timer.Interval=15000;timer.Tick+=delegate {Update("heartbeat");};SetIcon("unknown",null,Color.FromArgb(131,144,139));
 }
 void Start(string codex,string profile) {
  if(!File.Exists(codex))throw new FileNotFoundException("Existing official Codex executable not found. Supply --codex.");
  try {Request("status",false);throw new InvalidOperationException("Codex Pace already runs on port 4317. Quit that app before launching another.");}catch(WebException){}
  string node=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"nodejs","node.exe");
  if(!File.Exists(node))throw new FileNotFoundException("Existing Node runtime not found.");
  ProcessStartInfo launch=new ProcessStartInfo(node,Quote(Path.Combine(root,"server.cjs"))+" --automatic --resident --codex "+Quote(codex)+" --profile "+Quote(profile));
  launch.WorkingDirectory=root;launch.UseShellExecute=false;launch.CreateNoWindow=true;launch.RedirectStandardOutput=true;launch.RedirectStandardError=true;
  server=new Process();server.StartInfo=launch;server.OutputDataReceived+=delegate{};server.ErrorDataReceived+=delegate{};
  server.Start();server.BeginOutputReadLine();server.BeginErrorReadLine();tray.Visible=true;timer.Start();Update("heartbeat");
 }
 static string Quote(string value){return "\""+value.Replace("\"","")+"\"";}
 void OpenStatus(){Process.Start(new ProcessStartInfo("http://127.0.0.1:4317") { UseShellExecute=true });}
 IDictionary<string,object> Request(string endpoint,bool post) {
  using(WebClient web=new WebClient()) {
   web.Encoding=System.Text.Encoding.UTF8;
   web.Headers["X-Codex-Pace"]="local";
   string url="http://127.0.0.1:4317/api/"+endpoint+"?client="+client;
   string body=post?web.UploadString(url,"POST",""):web.DownloadString(url);
   return (IDictionary<string,object>)json.DeserializeObject(body);
  }
 }
 static object Get(IDictionary<string,object> value,string key){object result;return value!=null&&value.TryGetValue(key,out result)?result:null;}
 static double Number(object value){return value==null?0:Convert.ToDouble(value,CultureInfo.InvariantCulture);}
 static bool Bool(object value){return value!=null&&Convert.ToBoolean(value);}
 void Update(string endpoint) {
  try {
   IDictionary<string,object> state=Request(endpoint,true),pace=null;
   IEnumerable all=Get(state,"pace") as IEnumerable;
   if(all!=null)foreach(object raw in all){var p=raw as IDictionary<string,object>;if(pace==null||Priority(p)<Priority(pace))pace=p;}
   paused=Bool(Get(state,"paused"));pauseItem.Text=paused?"Resume collection":"Pause collection";
   double remaining=Number(Get(pace,"remaining"));
   var display=Get(pace,"display") as IDictionary<string,object>;
   var budget=Get(pace,"budget") as IDictionary<string,object>;
   string kind=paused?"paused":Get(state,"error")!=null?"error":budget==null?"unknown":Convert.ToString(Get(budget,"status"));
   string label=kind=="budget"?Convert.ToString(Get(budget,"label")):null;
   Color color=Color.FromArgb(65,78,83);object[] rgb=Get(budget,"color") as object[];
   if(rgb!=null)color=Color.FromArgb((int)Number(rgb[0]),(int)Number(rgb[1]),(int)Number(rgb[2]));
   SetIcon(kind,label,color);
   tray.Text=BuildTooltip(pace,display,kind,label);
   IEnumerable notices=Get(state,"notices") as IEnumerable;
   if(notices!=null&&!paused&&Get(state,"error")==null)foreach(object raw in notices){var n=raw as IDictionary<string,object>;if(seen.Add(Convert.ToString(Get(n,"id"))))tray.ShowBalloonTip(6000,Convert.ToString(Get(n,"title")),Convert.ToString(Get(n,"text")),ToolTipIcon.Info);}
   var proof=new Dictionary<string,object>{{"checkedAt",Get(state,"lastSuccess")},{"icon",kind},{"iconLabel",label},{"iconColor",color.ToArgb()},{"iconSize",SystemInformation.SmallIconSize.Width},{"remaining",remaining},{"paused",paused},{"tooltip",tray.Text},{"collectorRunning",Get(state,"collectorRunning")},{"budget",budget},{"display",display}};
   if(pace!=null)proof["pace"]=pace;
   File.WriteAllText(Path.Combine(root,"tray-state.local.json"),json.Serialize(proof));
  }catch(Exception){SetIcon("error",null,Color.FromArgb(175,53,53));tray.Text="Budget unavailable | collector error; last data is stale";}
 }
 static string Pacific(DateTimeOffset time,string format){return TimeZoneInfo.ConvertTime(time,TimeZoneInfo.FindSystemTimeZoneById("Pacific Standard Time")).ToString(format,CultureInfo.InvariantCulture).Replace("AM","am").Replace("PM","pm");}
 static string AddTooltip(string text,string detail){return text.Length+detail.Length+3<=63?text+" | "+detail:text;}
 static string FormatBudget(object value,int digits){if(value==null)return "n/a";double n=Number(value);return n>=10000?n.ToString("0.#E+0",CultureInfo.InvariantCulture):n.ToString(digits==2?"0.##":"0.###",CultureInfo.InvariantCulture);}
 static string BuildTooltip(IDictionary<string,object> pace,IDictionary<string,object> display,string kind,string label){
  if(pace==null)return "Budget unavailable | waiting for official quota";
  if(kind!="budget")return kind=="reset"?"Budget unavailable: reset | fresh quota needed":"Budget unavailable: "+kind+" | refresh quota";
  var budget=Get(pace,"budget") as IDictionary<string,object>;
  string basisBudget=Convert.ToString(Get(budget,"basis")),allocationBasis=basisBudget=="morning reconstructed"?"AM recon":basisBudget=="first-reading estimate"?"late est":"AM fixed";
  string text=FormatBudget(Get(budget,"today"),2)+"pp day left | "+(Get(budget,"hourly")==null?"hourly n/a":FormatBudget(Get(budget,"hourly"),2)+"pp/wakeh")+" | "+allocationBasis;
  if(Get(budget,"hourly")==null)return AddTooltip(text,"next morning pending");
  if(Number(Get(budget,"today"))<0)return AddTooltip(text,"over allowance");
  if(Number(Get(pace,"remaining"))<=0)return AddTooltip(text,"quota exhausted");
  var forecast=Get(display,"forecast") as IDictionary<string,object>;
  if(forecast==null)return AddTooltip(text,"daily forecast unavailable");
  var measurement=Get(display,"measurement") as IDictionary<string,object>;
  string basis=Convert.ToString(Get(display,"basis")),provenance=basis=="partial-day observed"?"partial":basis=="today since-reset estimate"?(Bool(Get(measurement,"windowStartInferred"))?"inferred":"estimate"):"observed";
  string state=Convert.ToString(Get(forecast,"state")),detail=null;
  if(state=="before-reset"&&Get(forecast,"at")!=null){
   DateTimeOffset zero=new DateTimeOffset(1970,1,1,0,0,0,TimeSpan.Zero).AddMilliseconds(Number(Get(forecast,"at")));
   detail="est0%"+Pacific(zero,"M/d HH:mm")+" PT "+provenance;
   if(text.Length+detail.Length+3>63)detail="est0%"+Pacific(zero,"M/d HH:mm")+" PT";
  }else if(state=="not-before-reset")detail="est"+FormatBudget(Get(forecast,"remainingAtReset"),2)+"% at reset "+provenance;
  else if(state=="zero-observed")detail="no observed burn; "+provenance;
  if(detail!=null&&text.Length+detail.Length+3>63&&detail.EndsWith(" "+provenance))detail=detail.Substring(0,detail.Length-provenance.Length-1);
  return detail==null?text:AddTooltip(text,detail);
 }
 void VerifyTooltips(){
  var budget=new Dictionary<string,object>{{"today",6.94},{"hourly",13.25},{"basis","morning reconstructed"}};
  var pace=new Dictionary<string,object>{{"remaining",62},{"budget",budget}};
  var forecast=new Dictionary<string,object>{{"state","before-reset"},{"at",(DateTimeOffset.Parse("2026-10-06T20:57:00Z")-new DateTimeOffset(1970,1,1,0,0,0,TimeSpan.Zero)).TotalMilliseconds}};
  var display=new Dictionary<string,object>{{"basis","partial-day observed"},{"forecast",forecast}};
  var results=new List<object>();
  Action<string,string,string> check=(name,kind,expected)=>{string assigned=BuildTooltip(pace,display,kind,null);if(assigned.Length>63||!assigned.Contains(expected))throw new Exception("Daily allowance tooltip failed: "+name);results.Add(new Dictionary<string,object>{{"case",name},{"assignedText",assigned},{"length",assigned.Length},{"passed",true}});};
  check("fixed daily remainder and suggested catch-up","budget","6.94pp day left | 13.25pp/wakeh");check("morning reconstruction provenance","budget","AM recon");
  budget["today"]=.3;budget["hourly"]=.5;check("computed Pacific forecast secondary when space permits","budget","est0%10/6 13:57 PT");
  forecast["state"]="not-before-reset";forecast["remainingAtReset"]=32.4;check("allowance left at reset secondary","budget","est32.4% at reset");
  forecast["state"]="zero-observed";check("zero observed usage secondary","budget","no observed burn");
  budget["today"]=-2.3;budget["hourly"]=0;check("negative overspending is retained","budget","-2.3pp day left");
  foreach(string kind in new[]{"paused","stale","error","reset","unknown"})check(kind,kind,"Budget unavailable");
  budget["today"]=6.94;budget["hourly"]=null;check("overnight suggestion unavailable without discarding balance","budget","6.94pp day left | hourly n/a");
  budget["today"]=0;budget["hourly"]=0;pace["remaining"]=0;check("zero quota explicitly exhausted","budget","quota exhausted");
  budget["today"]=100;budget["hourly"]=100000;pace["remaining"]=100;forecast["state"]="before-reset";check("large catch-up rates fit native limit","budget","100pp day left");
  File.WriteAllText(Path.Combine(root,"tray-tooltip-verification.json"),json.Serialize(new Dictionary<string,object>{{"verifiedAt",DateTime.UtcNow.ToString("o")},{"casesPassed",results.Count},{"fixtureOnly",true},{"results",results}}));
 }
 static double Priority(IDictionary<string,object> p){if(p==null)return 1000;var b=Get(p,"budget") as IDictionary<string,object>;return Convert.ToString(Get(b,"status"))=="budget"?Number(Get(b,"today")):1000;}
 static readonly Dictionary<char,string[]> Glyphs=new Dictionary<char,string[]> {
  {'0',new[]{"111","101","101","101","111"}}, {'1',new[]{"010","110","010","010","111"}},
  {'2',new[]{"111","001","111","100","111"}}, {'3',new[]{"111","001","111","001","111"}},
  {'4',new[]{"101","101","111","001","001"}}, {'5',new[]{"111","100","111","001","111"}},
  {'6',new[]{"111","100","111","101","111"}}, {'7',new[]{"111","001","010","010","010"}},
  {'8',new[]{"111","101","111","101","111"}}, {'9',new[]{"111","101","111","001","111"}},
  {'x',new[]{"000","101","010","101","000"}}, {'.',new[]{"0","0","0","0","1"}},
  {'<',new[]{"001","010","100","010","001"}}, {'>',new[]{"100","010","001","010","100"}},
  {'-',new[]{"000","000","111","000","000"}}, {'+',new[]{"000","010","111","010","000"}},
  {'?',new[]{"111","001","010","000","010"}}, {'R',new[]{"110","101","110","101","101"}}
 };
 static double Linear(int channel){double v=channel/255.0;return v<=.04045?v/12.92:Math.Pow((v+.055)/1.055,2.4);}
 static Bitmap RenderIcon(string kind,string label,Color color,int size) {
  if(size!=16){Bitmap scaled=new Bitmap(size,size);using(Bitmap basis=RenderIcon(kind,label,color,16))using(Graphics target=Graphics.FromImage(scaled)){target.InterpolationMode=InterpolationMode.NearestNeighbor;target.PixelOffsetMode=PixelOffsetMode.Half;target.DrawImage(basis,new Rectangle(0,0,size,size),0,0,16,16,GraphicsUnit.Pixel);}return scaled;}
  Bitmap bmp=new Bitmap(size,size);using(Graphics g=Graphics.FromImage(bmp)) {
   g.Clear(Color.Transparent);using(Brush back=new SolidBrush(color))g.FillRectangle(back,0,0,size,size);
   double l=.2126*Linear(color.R)+.7152*Linear(color.G)+.0722*Linear(color.B);Color ink=l>.179?Color.FromArgb(10,20,15):Color.White;
   using(Brush brush=new SolidBrush(ink))using(Pen pen=new Pen(ink,Math.Max(1,size/12))) {
    if(kind=="budget"||kind=="unknown"||kind=="reset"||kind=="no-time") {
     string text=kind=="budget"?label:kind=="reset"?"R":"?";if(text.StartsWith("0."))text=text.Substring(1);int width=0;foreach(char ch in text)width+=Glyphs[ch][0].Length+1;width--;
     int height=Glyphs[text[0]].Length,sx=Math.Max(1,(size-2)/width),sy=2,left=(size-width*sx)/2,top=(size-height*sy)/2;
     foreach(char ch in text){string[] glyph=Glyphs[ch];for(int y=0;y<glyph.Length;y++)for(int x=0;x<glyph[y].Length;x++)if(glyph[y][x]=='1')g.FillRectangle(brush,left+x*sx,top+y*sy,sx,sy);left+=(glyph[0].Length+1)*sx;}
    }else if(kind=="paused"){g.FillRectangle(brush,size*.27f,size*.2f,size*.16f,size*.6f);g.FillRectangle(brush,size*.57f,size*.2f,size*.16f,size*.6f);}
    else if(kind=="stale"){g.DrawEllipse(pen,size*.18f,size*.18f,size*.64f,size*.64f);g.DrawLine(pen,size*.5f,size*.25f,size*.5f,size*.5f);g.DrawLine(pen,size*.5f,size*.5f,size*.72f,size*.64f);}
    else {g.DrawLine(pen,size*.2f,size*.2f,size*.8f,size*.8f);g.DrawLine(pen,size*.8f,size*.2f,size*.2f,size*.8f);}
   }
  }return bmp;
 }
 void SetIcon(string kind,string label,Color color) {
  int size=Math.Max(16,Math.Min(32,SystemInformation.SmallIconSize.Width));string key=kind+":"+label+":"+color.ToArgb()+":"+size;if(key==iconKey)return;iconKey=key;
  using(Bitmap bmp=RenderIcon(kind,label,color,size)){IntPtr handle=bmp.GetHicon();Icon next=(Icon)Icon.FromHandle(handle).Clone();DestroyIcon(handle);Icon old=tray.Icon;tray.Icon=next;if(old!=null)old.Dispose();}
 }
 void VerifyIcons() {
  string[] labels={"6.9","5.1","0","-2.3","100","-<.1",null,null,null,null};
  string[] kinds={"budget","budget","budget","budget","budget","budget","unknown","paused","stale","error"};
  Color[] colors={Color.FromArgb(65,78,83),Color.FromArgb(65,78,83),Color.FromArgb(65,78,83),Color.FromArgb(65,78,83),Color.FromArgb(65,78,83),Color.FromArgb(65,78,83),Color.Gray,Color.Gray,Color.Gray,Color.FromArgb(175,53,53)};
  using(Bitmap sheet=new Bitmap(1100,330))using(Graphics g=Graphics.FromImage(sheet)) {
   g.Clear(Color.FromArgb(244,245,240));using(Font font=new Font("Segoe UI",9)){
    for(int i=0;i<labels.Length;i++)g.DrawString(labels[i]??kinds[i],font,Brushes.DarkSlateGray,95+i*100,8);
    int row=0;foreach(int size in new[]{16,20,24,32}){g.DrawString(size+"px actual",font,Brushes.DarkSlateGray,8,48+row*70);
     for(int i=0;i<labels.Length;i++)using(Bitmap b=RenderIcon(kinds[i],labels[i],colors[i],size)){b.Save(Path.Combine(root,"budget-"+(labels[i]??kinds[i]).Replace("<","lt")+"-"+size+".png"));g.DrawImageUnscaled(b,110+i*100,40+row*70);}
     row++;
    }
   }sheet.Save(Path.Combine(root,"tray-budget-preview.png"));
  }
 }
 void Quit(){if(closing)return;closing=true;timer.Stop();if(server!=null){try{Request("quit",true);}catch{}if(!server.HasExited){if(!server.WaitForExit(2500))server.Kill();}}tray.Visible=false;ExitThread();}
 protected override void Dispose(bool disposing){if(disposing){Quit();timer.Dispose();tray.Visible=false;if(tray.Icon!=null)tray.Icon.Dispose();tray.ContextMenuStrip.Dispose();tray.Dispose();if(server!=null)server.Dispose();}base.Dispose(disposing);}
}
