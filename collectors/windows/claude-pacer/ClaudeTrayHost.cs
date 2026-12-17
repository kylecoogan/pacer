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
internal sealed class ClaudeTrayHost : ApplicationContext {
 [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr handle);
 readonly NotifyIcon tray=new NotifyIcon();
 readonly System.Windows.Forms.Timer timer=new System.Windows.Forms.Timer();
 readonly HashSet<string> seen=new HashSet<string>();
 readonly JavaScriptSerializer json=new JavaScriptSerializer { MaxJsonLength=8000000 };
 readonly string root=AppDomain.CurrentDomain.BaseDirectory;
 Process server;ToolStripMenuItem pauseItem;bool paused,closing;string iconKey="";
 int serverRecoveries;DateTime nextServerRecovery=DateTime.MinValue;
 [STAThread] static int Main(string[] args){Application.EnableVisualStyles();try{using(ClaudeTrayHost app=new ClaudeTrayHost()){if(Array.IndexOf(args,"--verify-icons")>=0){app.VerifyIcons();return 0;}if(Array.IndexOf(args,"--verify-tooltips")>=0){app.VerifyTooltips();return 0;}app.Start();Application.Run(app);}return 0;}catch(Exception e){File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"tray-error.local.txt"),e.GetType().Name+": "+e.Message);return 1;}}
 ClaudeTrayHost(){var menu=new ContextMenuStrip();menu.Items.Add("Open Claude Pacer",null,delegate{OpenStatus();});menu.Items.Add("Refresh usage",null,delegate{Update("refresh");});pauseItem=new ToolStripMenuItem("Pause receiving",null,delegate{Update(paused?"resume":"pause");});menu.Items.Add(pauseItem);menu.Items.Add(new ToolStripSeparator());menu.Items.Add("Quit",null,delegate{Quit();});tray.ContextMenuStrip=menu;tray.DoubleClick+=delegate{OpenStatus();};timer.Interval=15000;timer.Tick+=delegate{Update("status");};SetIcon("unknown",null,Color.FromArgb(65,78,83));}
 void Start(){try{Request("status",false);throw new InvalidOperationException("Claude Pacer is already running on port 4318.");}catch(WebException){}StartServer();tray.Visible=true;timer.Start();Update("status");}
 void StartServer(){string node=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"nodejs","node.exe");if(!File.Exists(node))throw new FileNotFoundException("Existing Node runtime is required.");var launch=new ProcessStartInfo(node,"\""+Path.Combine(root,"server.cjs")+"\""){WorkingDirectory=root,UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true};server=new Process{StartInfo=launch};server.OutputDataReceived+=delegate{};server.ErrorDataReceived+=delegate{};server.Start();server.BeginOutputReadLine();server.BeginErrorReadLine();ServerHealth("running",null);}
 void ServerHealth(string state,int? exitCode){try{File.WriteAllText(Path.Combine(root,"server-health.local.json"),json.Serialize(new Dictionary<string,object>{{"checkedAt",DateTime.UtcNow.ToString("o")},{"state",state},{"automaticRestarts",serverRecoveries},{"exitCode",exitCode},{"processId",server==null?null:(object)server.Id}}));}catch{}}
 void RecoverServer(){
  if(closing||paused||(server!=null&&!server.HasExited)||serverRecoveries>=3||DateTime.UtcNow<nextServerRecovery)return;
  // Only the exited child owned by this tray can be replaced. An answering local
  // collector, a live child, a pause or an exhausted retry budget blocks a launch.
  try{Request("status",false);return;}catch(WebException){}catch{return;}
  int? code=server==null?null:(int?)server.ExitCode;serverRecoveries++;nextServerRecovery=DateTime.UtcNow.AddSeconds(serverRecoveries==1?60:serverRecoveries==2?120:300);ServerHealth("recovering",code);
  if(server!=null)server.Dispose();server=null;try{StartServer();}catch{ServerHealth("restart-failed",null);}
 }
 void OpenStatus(){Process.Start(new ProcessStartInfo("http://127.0.0.1:4318"){UseShellExecute=true});}
 IDictionary<string,object> Request(string endpoint,bool post){using(var web=new WebClient()){web.Encoding=System.Text.Encoding.UTF8;web.Headers["X-Claude-Pacer"]="local";string url="http://127.0.0.1:4318/api/"+endpoint;return (IDictionary<string,object>)json.DeserializeObject(post?web.UploadString(url,"POST",""):web.DownloadString(url));}}
 static object Get(IDictionary<string,object> value,string key){object result;return value!=null&&value.TryGetValue(key,out result)?result:null;}
 static double Number(object value){return value==null?0:Convert.ToDouble(value,CultureInfo.InvariantCulture);}
 static bool Bool(object value){return value!=null&&Convert.ToBoolean(value);}
 static string Format(object value){if(value==null)return "n/a";double n=Number(value);return n>=10000?n.ToString("0.#E+0",CultureInfo.InvariantCulture):n.ToString("0.##",CultureInfo.InvariantCulture);}
 static string Tooltip(string kind,IDictionary<string,object> budget){if(kind!="budget")return "Claude daily allowance: "+kind+" | check local app";string core=Format(Get(budget,"today"))+"pp day | "+Format(Get(budget,"hourly"))+"pp/wakeh | official UI";if(core.Length>63)core=Format(Get(budget,"today"))+"pp day | official UI, propagation unknown";return core;}
 void Update(string endpoint){try{var s=Request(endpoint,endpoint!="status");serverRecoveries=0;nextServerRecovery=DateTime.MinValue;paused=Bool(Get(s,"paused"));pauseItem.Text=paused?"Resume receiving":"Pause receiving";IDictionary<string,object> weekly=null;var windows=Get(s,"windows") as IEnumerable;if(windows!=null)foreach(var item in windows){var w=item as IDictionary<string,object>;if(Convert.ToString(Get(w,"slot"))=="seven_day")weekly=w;}var budget=Get(weekly,"budget") as IDictionary<string,object>;string kind=paused?"paused":Get(s,"error")!=null?"error":budget==null?"unknown":Convert.ToString(Get(budget,"status"));string label=kind=="budget"?Convert.ToString(Get(budget,"label")):null;Color color=kind=="error"?Color.FromArgb(175,53,53):Color.FromArgb(65,78,83);SetIcon(kind,label,color);tray.Text=Tooltip(kind,budget);var notices=Get(s,"notices") as IEnumerable;if(notices!=null&&!paused&&Get(s,"error")==null&&Bool(Get(Get(s,"access") as IDictionary<string,object>,"numeric")))foreach(var raw in notices){var n=raw as IDictionary<string,object>;if(seen.Add(Convert.ToString(Get(n,"id"))))tray.ShowBalloonTip(6000,Convert.ToString(Get(n,"title")),Convert.ToString(Get(n,"text")),ToolTipIcon.Info);}File.WriteAllText(Path.Combine(root,"tray-state.local.json"),json.Serialize(new Dictionary<string,object>{{"verifiedAt",DateTime.UtcNow.ToString("o")},{"icon",kind},{"label",label},{"assignedTooltip",tray.Text},{"tooltipCharacters",tray.Text.Length},{"budget",budget},{"sourceMode",Get(s,"sourceMode")}}));}catch{SetIcon("error",null,Color.FromArgb(175,53,53));tray.Text="Claude Pacer disconnected | numeric quota unavailable";RecoverServer();}}
 void VerifyTooltips(){var results=new List<object>();foreach(string kind in new[]{"unknown","paused","stale","error","reset","budget"}){var b=new Dictionary<string,object>{{"today",6.94},{"hourly",12345.6}};string text=Tooltip(kind,b);if(text.Length>63||kind=="budget"&&!text.Contains("official UI"))throw new Exception("Tooltip verification failed");results.Add(new{kind=kind,text=text,length=text.Length});}File.WriteAllText(Path.Combine(root,"tray-tooltip-verification.json"),json.Serialize(new{casesPassed=results.Count,fixtureOnly=true,results=results}));}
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
