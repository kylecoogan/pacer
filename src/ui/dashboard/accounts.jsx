import React from 'react';
import {ArrowUpRight,ChevronRight,TriangleAlert,Hourglass,Settings2} from 'lucide-react';
import {Name,ProviderMark} from '../shared/shared.jsx';
import {percent,duration,stamp} from '../orbit-model.cjs';
const statusText={connecting:'Connecting',stale:'Stale',offline:'Offline',paused:'Paused',signin:'Sign in',unavailable:'No reading',reset:'Reset pending'};
function sourceAge(a,now){
 if(!a.current)return statusText[a.status];
 if(a.observed==null)return 'No reading';
 const age=Math.floor((now-a.observed)/60000);
 return age<=0?'Just now':age+'m ago';
}
function arcPoint(deg,r=72){
 const rad=deg*Math.PI/180;
 return [90+r*Math.sin(rad),86-r*Math.cos(rad)];
}
function displayPct(n,decimal=false){
 if(n===null)return '—';
 if(n>0&&n<1)return '<1%';
 if(n<100&&n>99)return '>99%';
 return Number(n.toFixed(decimal?1:0))+'%';
}
export function LimitDial({a,row,zone,open,caption,bar=false,now=Date.now()}){
 const dial=row.remaining,kind=row.kind,active=dial>0;
 const label=kind==='week'&&a.name==='Claude'&&!caption?'All models · weekly':kindName[kind];
 const unavailable=row.expired?'Reset pending':'Waiting for data';
 const detail=dial===null?unavailable:percent(dial)+' left, '+percent(100-dial)+' used. Resets '+stamp(row.reset,zone);
 const path='M '+arcPoint(-129).join(' ')+' A72 72 0 1 1 '+arcPoint(129).join(' ');
 const amount=displayPct(dial,true);
 const dated=dial!==null&&!row.expired&&Number.isFinite(row.reset)&&row.reset>now;
 const countdown=dated?duration(row.reset-now):null;
 return <button type="button" className="limit-figure" onClick={()=>open(a.name)} data-limit={kind} data-left={dial??''} data-week={kind==='week'?dial??'':undefined}
   data-empty={dial===null} data-exhausted={dial===0} aria-label={a.name+' '+label+', '+detail} title={detail}>
  <span className="limit-label">{label}</span>
  <span className="limit-orbit" data-dial={dial??''}>
  <svg viewBox="0 0 180 147" aria-hidden="true" preserveAspectRatio="xMidYMid meet">
   <path d={path} className="track"/>
   {active&&<path d={path} pathLength="100" strokeDasharray={dial+' 100'} className="arc"/>}
   {Array.from({length:37},(_,i)=><path key={i} className="tick" d={'M90 25v'+(i%6?3:6)} transform={'rotate('+(-129+i*258/36)+' 90 86)'}/>)}
  </svg>

   <span className="orbit-copy"><strong className={amount.length>4?'long-number':''}>{amount}</strong>
    <span>{dial===null?'':dial===0?'at limit':'left'}</span>
   </span>
  </span>
  {bar&&dial!==null&&<span className="limit-bar" aria-hidden="true"><i style={{width:dial+'%'}}/></span>}
  <span className="limit-used">{dial===null?unavailable:caption||percent(100-dial)+' used'}</span>
  {bar&&dated&&<span className="limit-reset">
   <time dateTime={new Date(row.reset).toISOString()}>{stamp(row.reset,zone)}</time>
   <span className="time-to-reset">Resets in <b>{countdown}</b></span>
  </span>}
 </button>
}
function message(a,now,zone){
 if(a.ended&&a.status!=='signin')return 'Waiting for the new weekly balance.';
 if(a.status==='signin')return 'Sign in through '+(a.name==='Gemini'?'Antigravity':a.name==='Claude'?'Claude Code':'Codex')+'.';
 if(a.status==='paused')return 'Resume collection in the tray.';
 if(a.status==='connecting')return 'Checking for a recent reading…';
 if(a.observed!==null)return 'Last reading '+stamp(a.observed,zone);
 return 'Check the connection in Settings.';
}
function budgetText(a){
 if(a.today===null)return a.graph.decreases?'Usage changed · budget paused':'Waiting for today’s starting balance';
 if(a.allocated===0)return a.used?percent(a.used)+' of week used outside plan':'No budget planned for these hours';
 if(a.over)return percent(Math.abs(a.today))+' of weekly limit over today’s budget';
 return (a.estimated?'Est. ':'')+percent(a.today)+' of weekly limit left today';
}
export function AccountCard({a,now,zone,open,settings,check,allMissing}){
 const checking=check?.state==='checking';
 const historyError=a.raw.windows.some(w=>w.weeklyHistory?.error||w.weeklyAllowanceError);
 const expired=a.ended&&a.status!=='signin';
 const limits=[a.session,{kind:'week',remaining:a.week,reset:a.expires,expired},a.fable].filter(Boolean);
 const displayLimits=limits.some(r=>r.remaining!==null);
 const weight=displayLimits?limits.length:1;
 return <article className="account" data-brand={a.name} data-provider={a.name} data-state={a.status} data-observed-at={a.observed===null?'':new Date(a.observed).toISOString()}
    data-columns={weight} style={{'--columns':weight}} aria-label={a.name+' usage'}>
  <header className="line">
   <button type="button" className="name-action" onClick={()=>open(a.name)} aria-label={a.name+' details'}><Name name={a.name}/><ArrowUpRight/></button>
   <span className="source"><span className="age" title={a.observed!==null?'Last successful reading '+stamp(a.observed,zone):'No successful reading'}>{checking?'Checking':sourceAge(a,now)}</span></span>
  </header>
  {displayLimits?<div className="limit-collection">
   {limits.map(row=><LimitDial key={row.kind} bar {...{a,row,zone,open,now}}/>)}
  </div>:<div className="empty-gauge" data-week="">
   {expired?<Hourglass/>:<Settings2/>}
   <strong>{expired?'New week pending':a.status==='signin'?'Sign-in required':a.status==='offline'?'Connection lost':'Waiting for data'}</strong>
   {(!allMissing||a.status==='signin')&&<span>{message(a,now,zone)}</span>}
   {!allMissing&&!expired&&a.status!=='connecting'&&<button type="button" className="text-link" onClick={()=>settings('usage')}>Settings <ChevronRight/></button>}
  </div>}
  {historyError&&<p role="status" className="check-note"><TriangleAlert/> New history couldn’t be saved. Pacer will retry.</p>}
  {check?.state==='error'&&<button className="check-note" type="button" onClick={()=>open(a.name)} title={check.message}><TriangleAlert/>Refresh failed · See details</button>}
 </article>;
}
function DailyLine({a,open,zone}){
 const budget=a.allocated!==null&&a.allocated>0;
 const explanation=a.current?budgetText(a):a.status==='signin'?'Sign in to see usage':a.ended?'Waiting for the next weekly reading':a.observed!==null?'Last reading '+stamp(a.observed,zone):'No current reading';
 const note=a.current?paceNote(a):statusText[a.status];
 return <button type="button" className={'plan-line'+(a.over&&budget?' over':'')} data-brand={a.name} data-warning={budget&&a.over||a.blocked} onClick={()=>open(a.name)}
   title={explanation+' · '+note} aria-label={a.name+' daily budget. '+(budget?displayPct(a.dial)+' left. ':'')+explanation+'. '+note+'. Open details.'}>
   <span className="plan-name"><ProviderMark name={a.name}/>{a.name}</span>
   {budget&&<span className="plan-track" aria-hidden="true"><i style={{width:a.dial+'%'}}/></span>}
   {budget&&<b data-daily={a.today}>{displayPct(a.dial)} left</b>}
   <span className="meter-caption">{explanation}</span>
   <span className="pace">{note}</span><ChevronRight/>
 </button>
}
export function DailyPlan({accounts,open,zone}){
 return <section className="daily-plan">
  <h2>Today’s pace</h2>
  <div className="plan-rows">{accounts.map(a=><DailyLine key={a.name} {...{a,open,zone}}/>)}</div>
 </section>
}
export function paceNote(a){
 if(!a.current)return statusText[a.status];
 if(a.week===0)return 'Weekly limit reached';
 if(a.session?.remaining===0)return '5-hour limit reached';
 if(a.fable?.remaining===0)return 'Fable limit reached';
 if(a.allocated===0&&!a.used)return 'No daily budget';
 if(a.over&&a.allocated>0)return 'Over today’s plan';
 if(a.graph.decreases&&!a.allocated)return 'Daily budget paused';
 if(!Number.isFinite(a.graph.delta))return 'Plan pending';
 if(Math.abs(a.graph.delta)<.5)return 'On pace this week';
 return a.graph.delta>0?'Above planned usage':'Below planned usage';
}
const kindName={week:'Weekly',session:'5-hour',fable:'Fable weekly'};
function Banked({a,open}){
 const reported=a.bank.remaining!==null;
 const rule=a.name==='Claude'?'Weekly date stays the same':'Reset date can move';
 return <button type="button" className="bank-row" data-brand={a.name}
   onClick={()=>open(a.name)} aria-label={'Banked resets for '+a.name}>
   <ProviderMark name={a.name}/><span><strong>{a.name}</strong><small>{rule}</small></span>
   <b>{a.bank.text}{reported?' available':''}</b><ChevronRight/>
 </button>
}
export function BankedResets({accounts,open,settings}){
 const banked=accounts.filter(a=>a.name==='Codex'||a.name==='Claude');
 const hasFable=accounts.some(a=>a.fable);
 const missing=accounts.some(a=>!a.current&&!a.ended);
 return <aside className="ledger" aria-label="Banked reset credits">
  <section className="bank-block">
   <h2>Banked resets</h2>
   {banked.map(a=><Banked key={a.name} a={a} open={open}/>)}
   {!banked.length&&<p className="quiet">Your providers haven’t reported any banked reset counts.</p>}
   {hasFable&&<div className="bank-note"><p className="quiet">A Fable reset restores Fable{accounts.find(a=>a.name==='Claude')?.session?' and the 5-hour limit':''}. Other weekly usage stays used.</p></div>}
   {missing&&<button type="button" className="repair-link" onClick={()=>settings('usage')}>Check connections <ChevronRight/></button>}
  </section>
 </aside>
}
