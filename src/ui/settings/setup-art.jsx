import React from 'react';
import {Check,Terminal,MessageSquare,UserRound,Sun,CloudMoon,ShieldCheck} from 'lucide-react';
import {GuideExample} from './guide-choice.jsx';
import {ProviderMark,names} from '../shared/shared.jsx';

const turn=(angle,r)=>[Math.sin(angle*Math.PI/180)*r,-Math.cos(angle*Math.PI/180)*r];
function Ticks({r,count,major=4}){
 return <g className="scale-ticks">{Array.from({length:count},(_,i)=>
  <path key={i} d={'M0 '+(-r)+'v'+(i%major?4:10)} strokeWidth={i%major?1:1.6}
   transform={'rotate('+i*360/count+')'}/>)}</g>
}
function Pulse({ready=false}){
 return <g className="pulse-hub">
  <circle r="49"/><circle r="60" fill="none" stroke="currentColor" opacity=".15"/>
  {ready?<Check x="-23" y="-23" width="46" height="46" strokeWidth="2.6"/>:
   <path d="M-32 2h16l8-22L5 22l9-28 5 8h14" fill="none" stroke="var(--paper)" strokeWidth="5.4" strokeLinejoin="round" strokeLinecap="round"/>}
 </g>
}
function Connections({providers,ready}){
 return <svg className="orbit-illustration" viewBox="-232 -232 464 464" aria-hidden="true">
  <Ticks r={213} count={96} major={8}/>
  {[0,90].map(angle=><path key={angle} d="M0 -208V208" stroke="var(--line)" strokeDasharray="2 6" transform={'rotate('+angle+')'}/>)}
  {names.map((name,i)=>{
   const selected=providers.includes(name),r=184-i*44,angle=[49,231,146][i],[x,y]=turn(angle,r);
   return <g key={name} data-brand={name} className="provider-orbit" data-selected={selected}>
    <circle r={r} fill="none" stroke="var(--line)" strokeWidth="1.3"/>
    <circle className="signal-orbit" transform={'rotate('+(angle+90)+')'} r={r} fill="none" pathLength="360"
     stroke="var(--ink)" strokeWidth="2" strokeLinecap="round" strokeDasharray="180 180"/>
    <g transform={'translate('+x+' '+y+')'}>
     <circle className="beacon" r="31" fill="var(--paper)" strokeWidth="1.5"/>
     <g transform="translate(-15 -15)"><ProviderMark name={name} size={30}/></g>
    </g>
   </g>
  })}
  <Pulse ready={ready}/>
 </svg>
}
function Workday({schedule:s}){
 const hours=Math.max(0,s.endHour-s.startHour);
 return <svg viewBox="-218 -218 436 436" className="clock-art" aria-hidden="true">
  <circle r="161" fill="none" stroke="var(--line)" strokeWidth="14"/>
  <circle className="hours-arc" r="161" pathLength="24" fill="none" stroke="var(--blue)" strokeWidth="14"
    strokeDasharray={hours+' 24'} strokeLinecap="round" opacity={hours?1:0}
    transform={'rotate('+(s.startHour*15-90)+')'}/>
  <Ticks r={141} count={96}/>
  {[s.startHour,s.endHour].map((h,i)=>{const [x,y]=turn(h*15,161);return <circle key={i} cx={x} cy={y} r="6" fill="var(--paper)" stroke="var(--blue)" strokeWidth="3"/>})}
  <g textAnchor="middle">
   <text x="0" y="-192">12 am</text><text x="191" y="6">6 am</text>
   <text x="0" y="202">12 pm</text><text x="-191" y="6">6 pm</text>
   {hours?<Sun size={30} x="-15" y="-71" stroke="var(--blue)"/>:<CloudMoon size={30} x="-15" y="-71"/>}
   <text className="clock-number" y="21">{hours||'—'}</text>
   <text className="clock-caption" y="52">{hours===1?'active hour':hours?'active hours':'Change your hours'}</text>
  </g>
 </svg>
}
const dayNames=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
function Week({weights}){
 const sum=weights.reduce((s,n)=>s+n,0);
 const days=[1,2,3,4,5,6,0].map(i=>({name:dayNames[i],value:sum?weights[i]/sum:0}));
 return <div className="split-art" aria-hidden="true">
  <div className="split-bars">
   {days.map(({name,value})=><div key={name} className="share-col" data-off={!value}>
    <span className="share-bar" style={{height:(value/Math.max(.25,...days.map(d=>d.value))*86)+'%'}}>
     <b>{sum?Number((value*100).toFixed(1))+'%':'—'}</b>
    </span>
    <span>{name}</span>
   </div>)}
  </div>
  <p>Share of a full week</p>
 </div>
}
function AdviceArt({agents,alerts}){
 const Icon=alerts?MessageSquare:agents.enabled?Terminal:ShieldCheck;
 const n=agents.clients.length;
 return <div className="agents-art">
  <svg viewBox="-210 -210 420 420" aria-hidden="true">
   <Ticks r={190} count={80} major={10}/>
   {[90,128,165].map((r,i)=><circle r={r} key={i} fill="none" stroke={agents.enabled?'var(--blue)':'var(--line)'} opacity={1-i*.29} strokeDasharray={i===2?'3 8':undefined}/>)}
   {n>0&&agents.clients.map((item,i)=>{
    const [x,y]=turn(55+i*360/n,128);
    return <g key={item} transform={'translate('+x+' '+y+')'}>
     <circle r="24" fill="var(--card)" stroke="var(--blue)"/>
     <UserRound x="-11" y="-11" size={22} stroke="var(--blue)"/>
    </g>
   })}
   <circle r="57" fill="var(--raised)"/><Icon x="-23" y="-23" size={46} stroke="var(--blue)"/>
  </svg>
 </div>
}
export function SetupArt({step,providers,schedule,agents,guide}){
 return <div className="step-art" aria-hidden="true">
  {step==='pace'?<GuideExample {...{schedule,guide}}/>:step==='hours'?<Workday schedule={schedule}/>:step==='week'?<Week weights={schedule.weekdayWeights}/>:
   step==='agents'||step==='alerts'?<AdviceArt agents={agents} alerts={step==='alerts'&&agents.alerts}/>:
   <Connections providers={providers} ready={step==='review'}/>}
 </div>
}
