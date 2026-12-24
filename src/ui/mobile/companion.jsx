import React,{useEffect,useLayoutEffect,useRef,useMemo,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {RefreshCw,ChevronLeft,ChevronRight,Settings2,MonitorSmartphone,WifiOff,Link2Off,QrCode,Clock3,ArrowRight,TriangleAlert} from 'lucide-react';
import {ScreenGuard,Brand,Name,Modal,IconButton,Segments} from '../shared/shared.jsx';
import {LimitDial} from '../dashboard/accounts.jsx';
import {HistoryChart} from '../dashboard/trends.jsx';
import {account,series} from '../companion-model.cjs';
import {duration,percent,stamp,refillNote} from '../orbit-model.cjs';
import {openClient} from './mobile.js';
import {HomeScreenGuide} from './home-screen.jsx';
import {PhoneSettings,ComputerDisplay,message} from './phone-settings.jsx';
import {DuetStatus,DuetDetails} from '../dashboard/duet-status.jsx';
import '../dashboard/orbit.css';
import './mobile.css';

const labels={connecting:'Connecting',paused:'Paused',stale:'Stale',offline:'Offline',reset:'Reset pending',signin:'Sign in on PC',unavailable:'No reading'};
const clockFormat={weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'};
function useOption(key,items,fallback){
 const [choice,set]=useState(()=>{
  try{const stored=localStorage.getItem(key);if(items.includes(stored))return stored}catch{}
  return fallback;
 });
 return [choice,value=>{set(value);try{localStorage.setItem(key,value)}catch{}}];
}
const timeLeft=(row,now)=>row.pending?'Reset pending':row.left===null?'No reading':duration(row.reset-now);
function age(at,now){
 if(!Number.isFinite(at)||at>now)return 'No reading';
 const mins=Math.floor((now-at)/60000);
 return mins<1?'Just now':mins<60?mins+'m ago':mins<1440?Math.floor(mins/60)+'h ago':Math.floor(mins/1440)+'d ago';
}
const exact=(at,zone)=>stamp(at,zone,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const compactDuration=(r,now)=>r.reset-now<60000?'<1m':duration(r.reset-now);
function Meter({row,now,zone,select}){
 const value=row.left,hasTime=value!==null&&row.reset>now;
 const valueText=value!==null?percent(value):row.last!==null?percent(row.last):'—';
 return <button type="button" className="usage-meter" onClick={()=>select(row)}
   data-limit={row.kind} data-left={value??''} data-empty={value===null} data-low={value===0}
   aria-label={row.name+' '+row.label+', '+(hasTime?valueText+' left. Resets '+exact(row.reset,zone)+', in '+timeLeft(row,now):timeLeft(row,now))+'. View details'}>
   <span className="limit-title">{row.label}</span>
   <span className="reading-track" aria-hidden="true"><i style={{width:(value??0)+'%'}}/></span>
   <strong>{valueText}</strong>
   {hasTime?<><time dateTime={new Date(row.reset).toISOString()}>{exact(row.reset,zone)}</time>
    <span className="limit-time">{compactDuration(row,now)}</span></>:
    <span className="unknown-limit">{row.pending?'Reset pending':row.last!==null?'Saved reading':'No reading'}</span>}
 </button>
}
function Provider({a,now,zone,select,dials}){
 const hasFable=a.limits.some(r=>r.kind==='fable');
 const bank=a.bank!==null?a.bank+' banked':a.current?'Banked not reported':'Banked unconfirmed';
 const rule=a.name==='Codex'?'Reset date can move':a.name==='Claude'?'Weekly date stays fixed':'Date rule not reported';
 const t=a.today===null?(a.current?'Today unknown':''):(a.estimated?'~':'')+percent(a.used)+' used today'+(a.allocated===0?' · outside hours':a.today<0?' · over pace':'');
 const valid=a.limits.some(r=>r.left!==null);
 return <article data-provider={a.name} data-brand={a.name} data-state={a.status} className="phone-account">
  <header className="account-title">
   <h2><Name name={a.name}/></h2>
   <span className="age" title={stamp(a.observed,zone)}>{a.current?age(a.observed,now):labels[a.status]}</span>
   {a.duet&&a.duet.status!=='expired'&&<button type="button" className="short-duet" onClick={()=>select('duet')}>
    Duet {a.duet.remainingCents===null?'· Reset':(a.duet.status==='stale'?'last ':'')+'$'+(a.duet.remainingCents/100).toFixed(2)}
   </button>}
   <span className="account-usage">{t}</span>
  </header>
  {!a.current&&<p className="saved-caption">{Number.isFinite(a.observed)?'Last reading '+stamp(a.observed,zone):'Check the connection on your computer.'}</p>}
  {dials&&valid?<div className="dial-strip">
    {a.limits.map(row=><LimitDial a={a} now={now} key={row.kind} row={{...row,remaining:row.left,expired:row.pending}} zone={zone}
     caption={row.left===null?timeLeft(row,now):<><time dateTime={new Date(row.reset).toISOString()}>{exact(row.reset,zone)}</time><span className="time-to-reset">Resets in {compactDuration(row,now)}</span></>}
     open={()=>select(row)}/>)}
   </div>:a.limits.map(row=><Meter row={row} now={now} zone={zone} key={row.kind} select={select}/>)}
  {a.duet&&a.duet.status!=='expired'&&<button className="phone-duet" type="button" onClick={()=>select('duet')}><DuetStatus account={a} zone={zone} now={now} compact/><ChevronRight/></button>}
  <div className="date-rule"><span>{bank}</span><span>{rule}</span></div>
  {hasFable&&<p className="fable-rule">Fable reset restores Fable{a.limits.some(r=>r.kind==='session')?' and the 5-hour limit':''}.</p>}
 </article>
}
function Pages({accounts,now,zone,select,value,setValue}){
 const index=Math.max(0,accounts.findIndex(a=>a.name===value));
 const current=accounts[index],start=useRef(null),moved=useRef(false);
 const turn=i=>{if(accounts[i])setValue(accounts[i].name)};
 function end(e){
  const from=start.current;start.current=null;
  if(!from||e.pointerId!==from.id)return;
  const dx=e.clientX-from.x,dy=e.clientY-from.y;
  if(Math.abs(dx)>44&&Math.abs(dx)>Math.abs(dy)*1.4){moved.current=true;turn(index+(dx<0?1:-1))}
 }
 return <div className="pager" aria-label="Provider pages" role="group"
   onKeyDown={e=>{
    if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){
     e.preventDefault();
     turn(e.key==='Home'?0:e.key==='End'?accounts.length-1:index+(e.key==='ArrowLeft'?-1:1));
    }
   }}
   onPointerDown={e=>{moved.current=false;start.current={x:e.clientX,y:e.clientY,id:e.pointerId}}}
   onPointerUp={end} onPointerCancel={()=>{start.current=null}}
   onClickCapture={e=>{if(moved.current&&e.detail){e.preventDefault();e.stopPropagation();moved.current=false}}}>
   <div className="page-content" key={current.name} aria-live="polite">
    <Provider a={current} dials {...{now,zone,select}}/>
   </div>
   {accounts.length>1&&<nav className="page-controls" aria-label="Choose a provider">
     <IconButton label="Previous provider" icon={ChevronLeft} disabled={!index} onClick={()=>turn(index-1)}/>
     {accounts.map((a,i)=><button key={a.name} data-brand={a.name} aria-pressed={i===index} onClick={()=>turn(i)}>{a.name}</button>)}
     <IconButton id="next-account" label="Next provider" icon={ChevronRight} disabled={index===accounts.length-1} onClick={()=>turn(index+1)}/>
   </nav>}
 </div>
}
function Dashboard({accounts,now,zone,open}){
 const [mode,setMode]=useOption('pacer.mobile.layout.v3',['Overview','Pages'],'Overview');
 const [value,setValue]=useState('');
 const focused=accounts.find(a=>a.name===value)||accounts[0];
 const zoneName=new Intl.DateTimeFormat(undefined,{timeZone:zone,timeZoneName:'short'}).formatToParts(now).find(p=>p.type==='timeZoneName')?.value;
 return <main className="mobile-grid" data-count={accounts.length} data-view={mode} data-clocks={accounts.flatMap(a=>a.limits).length}>
   <div className="trends-mobile">
    <HistoryChart primary accounts={accounts} zone={zone} emphasized={mode==='Pages'?focused.name:null}/>
   </div>
   <section className="mobile-limits" id="providers" aria-label="Usage left and resets">
    <div className="view-line">
     <h2>Usage left <span>· {zoneName}</span></h2>
     <div role="group" className="view-buttons" aria-label="Limit display">{['Overview','Pages'].map(v=>
      <button key={v} aria-pressed={v===mode} onClick={()=>setMode(v)}>{v}</button>)}</div>
    </div>
    {mode==='Overview'?<div className="provider-list">
     {accounts.map(a=><Provider key={a.name} a={a} select={open} {...{now,zone}}/>)}
    </div>:<Pages {...{accounts,now,zone,value,setValue}} select={open}/>}
   </section>
 </main>;
}
function Banks({accounts}){
 const eligible=accounts.filter(a=>a.name!=='Gemini');
 if(!eligible.length)return null;
 return <section className="phone-banks">
  <h2>Banked resets</h2>
  {eligible.map(a=><div key={a.name} data-brand={a.name} className="bank-copy">
   <div className="line"><Name name={a.name}/><strong>{a.bank!==null?a.bank+' available':a.current?'Not reported':'Unconfirmed'}</strong></div>
   <p>{a.name==='Codex'?'Using a reset can move the next reset date. A full limit keeps its date.':'Your weekly reset stays on schedule.'}</p>
   {a.limits.some(r=>r.kind==='fable')&&<p>A Fable reset restores Fable usage and the five-hour limit, when available. Other weekly usage stays used.</p>}
  </div>)}
 </section>
}
function Daily({accounts}){
 return <section className="daily-readings">
  <h2>Today’s pace</h2>
  {accounts.map(a=><div key={a.name} data-brand={a.name} className="daily-copy">
   <div className="line"><Name name={a.name}/><strong>{a.today===null?'Unavailable':!a.allocated?'Outside schedule':a.today<0?'Over guide':percent(a.dial)+' left'}</strong></div>
   {a.today!==null?<p>{a.estimated?'Estimated · ':''}{percent(a.used)} of your week used{!a.allocated?' outside your schedule.':' today. Your guide is '+percent(a.allocated)+'.'}</p>:
     <p>{a.current?'Waiting for today’s starting balance.':'Waiting for a current reading.'}</p>}
  </div>)}
 </section>
}
function Inspect({row,now,zone,close,refill}){
 return <Modal title={row?<Name name={row.name}/>:'Usage limit'} onClose={close}>
  {row?<div className="readout" data-brand={row.name}>
   <h3>{row.label}{row.name==='Claude'&&row.kind==='week'?' · All models':''}</h3>
   {row.left!==null?<><strong>{percent(row.left)} left</strong>
    <p>{percent(100-row.left)} used</p>
    <div className="next-time"><Clock3/>Resets in {duration(row.reset-now)}</div>
    <p>{stamp(row.reset,zone,{...clockFormat,timeZoneName:'short'})}</p>
   </>:<p>{row.pending?'Waiting for a new reading after reset.':'Current usage is unavailable.'}{row.last!==null?' Your last reading showed '+percent(row.last)+' left.':''}</p>}
   {row.kind==='week'&&row.left!==null&&refill&&<p>{refillNote(refill,zone)}</p>}
   {row.kind==='fable'&&<p>Fable has its own weekly limit. Your all-models limit also applies.</p>}
   {Number.isFinite(row.observed)&&<p>Last reading {stamp(row.observed,zone)}</p>}
  </div>:<p>This limit is no longer reported.</p>}
 </Modal>
}
function Connection({close,session,theme,setTheme,forget,open,from,unsaved,discard}){
 const [confirm,ask]=useState(false),[busy,wait]=useState(false),[error,report]=useState(false);
 async function revoke(){
  if(!confirm){ask(true);return}
  wait(true);report(false);
  if(!await forget()){wait(false);report(true)}
 }
 const privateRoute=location.hostname.endsWith('.ts.net');
 // Coming back from a page starts at the row that opened it.
 const row=page=>({onClick:()=>open(page),'data-autofocus':from===page||undefined});
 return <Modal title="Settings" onClose={close}>
  <div className="preferences-phone">
   <div className="route-info"><MonitorSmartphone/><div><strong>{privateRoute?(location.protocol==='https:'?'Tailscale + HTTPS':'Tailscale only'):'Trusted Wi-Fi'}</strong>
   <p>{session.control?'Controls allowed':'Read-only'} · {session.persistent?'Paired on this device':'Paired for this tab only'}</p></div></div>
   {session.device&&<div className="line device-match"><span>Device ID</span><b>{session.device}</b></div>}
   {session.control?<button type="button" className="primary" id="desktop-settings" {...row('settings')}>Computer settings <ChevronRight/></button>:
    <p>To change settings or refresh providers, open <b>Mobile view</b> on your computer. Match this device ID and choose <b>Allow controls</b>.</p>}
   {unsaved&&<div className="unsaved-settings" id="unsaved-settings"><p>You have unsaved changes in Computer settings.</p>
    <button type="button" id="discard-settings" onClick={()=>{discard();document.getElementById('desktop-settings')?.focus({preventScroll:true})}}>Discard changes</button></div>}
   {session.control&&<button type="button" className="secondary" id="computer-display" {...row('display')}>Computer display <ChevronRight/></button>}
   <button type="button" className="secondary" {...row('history')}>Detailed charts by provider <ChevronRight/></button>
   <button type="button" className="secondary" {...row('resets')}>Today’s pace and banked resets <ChevronRight/></button>
   <p>Keep Pacer open and your computer awake.{privateRoute?' Keep Tailscale connected on both devices.':' Stay on the same Wi-Fi.'}</p>
   <p>{session.control?'Refresh checks the selected providers on your computer. Settings apply to Pacer on all your screens.':'Refresh retrieves the latest readings already on your computer.'}</p>
   <div className="line option"><b>Theme</b><Segments label="Theme" items={['Dark','Light']} value={theme} onChange={setTheme}/></div>
   <HomeScreenGuide/>
   {session.paired&&<div className="revoke">
    {confirm&&<p>To use this view again, you’ll need a new code from your computer.{unsaved?' Your unsaved computer settings will be lost.':''}</p>}
    {error&&<p role="alert">Couldn’t reach Pacer. Retry or forget the device on your computer.</p>}
    <button type="button" disabled={busy} id="forget-device" onClick={revoke}><Link2Off/>{confirm?'Confirm removal':'Forget this device'}</button>
    {confirm&&<button type="button" disabled={busy} onClick={()=>{ask(false);report(false)}}>Cancel</button>}
   </div>}
  </div>
 </Modal>
}
function Join({phase,retry}){
 const [problem,set]=useState('');
 const paired=phase==='forgotten',lost=phase==='unreachable',full=phase==='full';
 const scanning=['connecting','reconnecting','paused'].includes(phase);
 const Icon=lost?WifiOff:paired?Link2Off:scanning?RefreshCw:QrCode;
 function submit(e){
  e.preventDefault();
  const raw=e.currentTarget.elements.code.value.trim().replace(/\s/g,'');
  const code=raw.startsWith(location.origin+'/#')?raw.split('#')[1]:raw;
  if(!/^[\w-]{22}$/.test(code)){set('Use the 22 characters shown on your computer.');return}
  history.replaceState(null,'','/#'+code);location.reload();
 }
 return <main className="start-mobile">
  <Icon className={scanning?'spin':''}/>
  <h1>{full?'Device list full':lost?'Can’t reach Pacer':paired?'Device removed':scanning?'Connecting…':'Pair this device'}</h1>
  {lost?<><p>Check that your computer is awake and Pacer is running. Check the connection on both devices.</p><button className="primary" onClick={retry}>Try again</button></>:
   scanning?<p>Checking for your latest usage.</p>:<>
    {full&&<p>Eight devices are paired. Forget a device on your computer to make room.</p>}
    <p>Open <b>Mobile view</b> in Pacer on your computer. Scan a new QR code or enter the pairing code here.</p>
    <form onSubmit={submit}>
     <label htmlFor="code">Pairing code</label>
     <input id="code" name="code" type="text" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" onChange={()=>set('')}/>
     {problem&&<p role="alert">{problem}</p>}
     <button className="primary" type="submit">Pair device <ArrowRight/></button>
    </form>
    <HomeScreenGuide/>
   </>}
 </main>
}
function Companion(){
 const [session,update]=useState({phase:'connecting'}),[popup,open]=useState(null),[syncing,setSync]=useState(false);
 const [theme,setTheme]=useOption('pacer.mobile.theme.v3',['Dark','Light'],matchMedia('(prefers-color-scheme: light)').matches?'Light':'Dark');
 const ref=useRef();
 // A computer settings form kept in memory away from its page: 'clean' or 'changed'.
 const [parked,park]=useState(null),[from,setFrom]=useState(null);
 const [notice,report]=useState('');
 useEffect(()=>{
  if(!notice)return;
  const timer=setTimeout(()=>report(''),notice==='Saved on your computer.'?2300:4700);
  return ()=>clearTimeout(timer);
 },[notice]);
 useEffect(()=>{
  const connection=openClient(update);ref.current=connection.client;
  return ()=>connection.dispose();
 },[]);
 useEffect(()=>{
  document.documentElement.dataset.theme=theme.toLowerCase();document.querySelector('meta[name="theme-color"]').content=theme==='Dark'?'#10151d':'#f5f6f9';
 },[theme]);
 const {saved,phase,offline}=session;
 const now=session.computerNow??Date.now(),providers=saved?.providers||[];
 const zone=providers.find(p=>p.chart?.cycle?.preferences?.timezone)?.chart.cycle.preferences.timezone;
 const charts=useMemo(()=>providers.map(series),[saved]);
 const accounts=providers.map((p,i)=>{const a=account(p,now,offline);return {...a,graph:{...charts[i],ended:a.ended}}});
 const detail=accounts.flatMap(a=>a.limits).find(r=>r.name===popup?.name&&r.kind===popup?.kind);
 const unsaved=parked==='changed';
 const close=()=>{
  if(unsaved&&['connection','display','history','resets'].includes(popup))report('Computer settings not saved yet. Open Settings to finish.');
  open(null);if(!unsaved)park(null);
 };
 const showList=page=>{setFrom(page);open('connection')};
 const leaveForm=form=>{park(form?form.changed?'changed':'clean':null);showList('settings')};
 // Closing the list returns focus here. Safari never focuses a tapped button, and
 // the settings form replaces the dashboard while it is open.
 useLayoutEffect(()=>{
  if(popup==='connection')document.getElementById('connection-menu')?.focus({preventScroll:true});
 },[popup]);
 const status=session.dataStale?'Updates delayed':phase==='connected'?'Connected':phase==='unreachable'?'PC offline':'Reconnecting';
 const retry=async()=>{
  if(syncing)return;setSync(true);
  try{
   if(session.control&&phase==='connected'){
    const result=await ref.current.refresh();
    report(result.error?message(result.error):result.failed?.length?'Couldn’t refresh '+result.failed.join(' and ')+'.':'Providers refreshed.');
   }
   await Promise.all([ref.current.connect(true),new Promise(resolve=>setTimeout(resolve,420))]);
  }finally{setSync(false)}
 };
 useEffect(()=>{
  if(!saved){open(null);park(null);return}
  if(session.control)return;
  const onPage=popup==='settings'||popup==='display';
  if(onPage)open(null);
  if(unsaved)report('Controls revoked. Your unsaved computer settings were discarded.');
  else if(onPage)report('Controls revoked. You can still view usage.');
  park(null);
 },[!!saved,session.control,popup,unsaved]);
 useEffect(()=>{
  const local=document.documentElement.dataset.pacerBuild;
  if(!local||!session.build||local===session.build||!session.visible||phase!=='connected'||popup||parked||syncing)return;
  // The previous release can finish an open editor before we replace its UI.
  const timer=setTimeout(()=>location.reload(),220);
  return ()=>clearTimeout(timer);
 },[session.build,session.saved,session.visible,phase,popup,parked,syncing]);
 const exitSettings=note=>{
  open(null);park(null);if(note)report(note);
  requestAnimationFrame(()=>document.getElementById('connection-menu')?.focus({preventScroll:true}));
 };
 const permitted=session.control&&!!saved,editing=popup==='settings'&&permitted;
 return <>
 {permitted&&(editing||parked)&&<div hidden={!editing}><PhoneSettings client={ref.current} exit={exitSettings} onBack={leaveForm} active={editing}/></div>}
 {!editing&&<div id="companion" data-phase={phase} data-linked={!!saved}>
  <header className="mobile-top">
   <Brand/>
   {saved&&<><span className="mobile-link" role="status" data-alert={!!offline}>{status}</span>
    <IconButton id="retry" icon={RefreshCw} spinning={syncing} label={session.control&&phase==='connected'?'Refresh providers':'Refresh from computer'} onClick={retry} disabled={syncing}/>
    <IconButton id="connection-menu" icon={Settings2} label={unsaved?'Settings, unsaved changes':'Settings'} data-unsaved={unsaved||undefined} onClick={()=>showList(null)}/></>}
  </header>
  {!saved?<Join phase={phase} retry={retry}/>:<>
   {offline&&<p className="reconnect"><TriangleAlert/>Showing saved readings. Pacer will reconnect automatically.</p>}
   <Dashboard {...{accounts,now,zone,open}}/>
   {notice&&<p className="phone-result" role="status">{notice}</p>}
   {popup==='connection'?<Connection {...{close,session,theme,setTheme,open,from,unsaved}} discard={()=>park(null)} forget={()=>ref.current.forget()}/>:
    popup==='display'&&session.control?<Modal title="Computer display" onClose={close} onBack={()=>showList('display')}><ComputerDisplay client={ref.current}/></Modal>:
    popup==='history'?<Modal title="Usage history" onClose={close} onBack={()=>showList('history')}>
     {accounts.map(a=><section key={a.name} className="solo-trends" data-brand={a.name}><h2><Name name={a.name}/></h2>
      <HistoryChart accounts={[a]} zone={zone} fixedMode="Week"/><HistoryChart accounts={[a]} zone={zone} fixedMode="Days"/>
     </section>)}
    </Modal>:popup==='resets'?<Modal title="Usage details" onClose={close} onBack={()=>showList('resets')}>
      <Banks accounts={accounts}/><Daily accounts={accounts}/>
    </Modal>:popup==='duet'?<Modal title="Duet credits" onClose={close}><DuetDetails account={accounts.find(a=>a.name==='Claude')} now={now}/></Modal>:popup&&typeof popup==='object'&&<Inspect row={detail} refill={accounts.find(a=>a.name===detail?.name)?.graph.refill} {...{now,zone,close}}/>}
  </>}
 </div>}
 </>
}
createRoot(document.getElementById('root')).render(<ScreenGuard><Companion/></ScreenGuard>);
