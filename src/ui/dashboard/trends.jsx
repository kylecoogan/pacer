import React,{useRef,useState,useLayoutEffect} from 'react';
import {labels,mode as guideMode} from '../pace-guide.cjs';
import {ChartNoAxesCombined,SlidersHorizontal} from 'lucide-react';
import {Segments} from '../shared/shared.jsx';
import {stamp,percent,pathToFull} from '../orbit-model.cjs';

function useSize(){
 const box=useRef(null);
 const [size,set]=useState({width:564,height:176});
 useLayoutEffect(()=>{
  const obs=new ResizeObserver(([entry])=>{
   const width=Math.round(entry.contentRect.width),height=Math.round(entry.contentRect.height);
   if(width>0&&height>0)set(last=>last.width===width&&last.height===height?last:{width,height});
  });
  obs.observe(box.current);
  return()=>obs.disconnect();
 },[]);
 return [box,size];
}
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
function averageStep(points,total){
 if(points.length<total*3)return points;
 // Preserve both extrema per pixel for spikes in a dense week.
 const out=[];
 for(let i=0;i<points.length;){
  const column=Math.floor(points[i].x*total);
  let lo=i,hi=i,next=i+1;
  while(next<points.length&&Math.floor(points[next].x*total)===column){
   if(points[next].amount<points[lo].amount)lo=next;
   if(points[next].amount>points[hi].amount)hi=next;
   next++;
  }
  for(const j of new Set([i,Math.min(lo,hi),Math.max(lo,hi),next-1]))out.push(points[j]);
  i=next;
 }
 return out;
}
function WeeklyLines({graphs,x,y,width,focus,showPlan}){
 return graphs.map(g=>{const full=pathToFull(g);return <g data-brand={g.name} key={g.name} opacity={focus&&focus!==g.name?.toLowerCase()?0.22:1} data-source={g.name}>
 {showPlan&&g.plan.length>1&&<polyline points={g.plan.map(p=>[x(p.x),y(p.amount)].join(',')).join(' ')} className="ideal"/>}
 {g.segments.map((seg,i)=>seg.length===1?<circle key={i} className="dot" cx={x(seg[0].x)} cy={y(seg[0].amount)} r={2.25}/>:<polyline key={i} className="actual" points={averageStep(seg,width).map(p=>[x(p.x),y(p.amount)].join(',')).join(' ')}/>)}
 {full&&<polyline points={full.map(p=>[x(p.x),y(p.amount)].join(',')).join(' ')} className="to-full"/>}
 {g.latest&&<circle className="endpoint" cx={x(g.latest.x)} cy={y(g.latest.amount)} r={4.5}/>}
 </g>});
}
function DayBars({graphs,x,y,keys,width}){
 const group=width/keys.length,step=Math.min(29,(group*.8)/graphs.length),bar=step*.81;
 return graphs.map((g,j)=><g key={g.name} data-brand={g.name}>{keys.map((key,i)=>{
  const d=g.days.find(v=>v.key===key);
  if(!d)return null;
  const left=x((i+.5)/keys.length)+(j-.5*(graphs.length-1))*step-bar/2;
  return <g key={key} data-day={d.key}>
    {d.budget!==null&&<rect x={left} y={y(d.budget)} width={bar} height={Math.max(1,y(0)-y(d.budget))} className={'budget-bar'+(d.reference?' reference':'')} rx={2}/>}
    {d.used!==null&&<rect x={left+1.2} y={Math.min(y(d.used),y(0)-2)} width={Math.max(1,bar-2.4)} height={Math.max(2,y(0)-y(d.used))} className="actual-bar" opacity={d.partial?.6:1} rx={1.5}/>}
  </g>;
 })}</g>);
}
function closest(g,fraction){
 const target=(g.end-g.start)*fraction+g.start;
 let best;
 for(const seg of g.segments)for(const p of seg)if(!best||Math.abs(p.at-target)<Math.abs(best.at-target))best=p;
 if(!best||Math.abs(best.at-target)>Math.max(15*60000,(g.end-g.start)*.024))return null;
 return best;
}
function Inspector({graphs,selected,daily,keys,zone}){
 const index=Math.min(keys.length-1,Math.floor(selected*keys.length)),key=keys[index];
 const heading=daily?key:Math.round(selected*100)+'% through each week';
 return <div className="inspector" aria-live="polite" style={selected>.52?{left:'6%'}:{right:'2%'}}>
 <b>{heading}</b>
 {graphs.map(g=>{
  const d=daily?g.days.find(day=>day.key===key):closest(g,selected);
  const amount=daily?d?.used:d?.amount;
  const label=amount==null?'No reading':(daily&&d?.partial?'≥ ':'')+percent(amount);
  return <div key={g.name} data-brand={g.name}><em>{g.name}</em><span>{label}
   {daily&&d?.budget!=null?' / '+percent(d.budget)+(d.reference?' est.':''):!daily&&d?' · '+stamp(d.at,zone):''}</span></div>;
 })}
 </div>;
}
function Graph({graphs,daily,zone,showPlan,focus}){
 const [box,{width,height}]=useSize();
 const [selected,select]=useState(null);
 const keys=[...new Set(graphs.flatMap(g=>g.days.filter(d=>!d.future).map(d=>d.key)))].sort().slice(-7);
 const left=width<400?31:38,right=21,base=height-23,top=12,span=Math.max(1,width-left-right);
 const x=v=>left+span*v;
 const vals=graphs.flatMap(g=>daily?g.days.flatMap(d=>[d.used||0,d.budget||0]):g.segments.flatMap(s=>s.map(p=>p.amount)));
 const max=daily?Math.ceil(Math.max(4,...vals)/4)*4:Math.ceil(Math.max(100,...vals)/20)*20;
 const y=v=>base-(base-top)*v/max;
 const markers=height<136?[0,.5,1]:[0,.25,.5,.75,1];
 const labels=daily?keys.map((key,i)=>({x:(i+.5)/keys.length,label:new Date(key+'T12:00:00Z').toLocaleDateString(undefined,{weekday:'short',timeZone:'UTC'})})):
  [{x:0,label:'Start'},...[1,2,3,4,5,6].filter(n=>width>390||n%2===0).map(n=>({x:n/7,label:n+'d'})),{x:1,label:'Reset'}];
 const empty=daily?!keys.length:!graphs.some(g=>g.segments.length);
 const move=e=>{const rect=e.currentTarget.getBoundingClientRect();select(clamp((e.clientX-rect.left-left)/span,0,1))};
 return <div className="graph" ref={box}>
 {empty?<div className="no-chart"><ChartNoAxesCombined/><strong>Waiting for usage history</strong><span>Your chart starts with a verified reading.</span></div>:
 <><svg width={width} height={height} viewBox={'0 0 '+width+' '+height} role="img" tabIndex={0}
  aria-label={daily?'Daily usage and budget, in percent of weekly limit. Arrow keys select a day.':'Percent used since each weekly reset. Arrow keys inspect readings.'}
  onPointerMove={move} onPointerDown={move} onPointerLeave={()=>select(null)} onBlur={()=>select(null)}
  onKeyDown={e=>{if(e.key==='Escape'&&selected!=null){e.stopPropagation();select(null)}if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
   e.preventDefault();const step=daily?1/keys.length:1/28;
   select(v=>clamp((v??(daily?1-step/2:.5))+(e.key==='ArrowLeft'?-step:step),0,1));
  }}}>
  {markers.map(n=><g key={n}><line className="grid-line" x1={left} x2={width-right} y1={y(max*n)} y2={y(max*n)}/><text y={y(max*n)+3.5} x={left-7} textAnchor="end">{percent(max*n)}</text></g>)}
  {labels.map((l,i)=><text key={i} x={x(l.x)} y={height-5} textAnchor="middle">{l.label}</text>)}
  {daily?<DayBars graphs={graphs} x={x} y={y} keys={keys} width={span}/>:<WeeklyLines graphs={graphs} x={x} y={y} width={span} showPlan={showPlan} focus={focus}/>}
  {selected!=null&&<line className="cursor" x1={x(selected)} x2={x(selected)} y1={top} y2={base}/>}
 </svg>
 {selected!=null&&<Inspector {...{graphs,selected,daily,keys,zone}}/>}</>}
 </div>;
}
export function HistoryChart({accounts,zone,settings,schedule,fixedMode,emphasized,primary=false}){
 const Heading=primary?'h1':'h2';
 const [mode,pick]=useState('Week'),[source,filter]=useState('All'),[focus,setFocus]=useState(null);
 const daily=(fixedMode||mode)==='Days',active=accounts.some(a=>a.name===source)?source:'All';
 const selected=active==='All'?accounts:accounts.filter(a=>a.name===active);
 const graphs=selected.map(a=>a.graph);
 const previous=selected.filter(a=>a.ended||!a.current&&a.graph.segments.length);
 const description=!graphs.some(g=>g.segments.length)?'Your provider’s readings will appear here.':previous.length?previous.map(a=>a.name).join(', ')+': saved history only':
  daily?'Filled bars show usage. Outlines show the budget.':
  graphs.some(g=>g.refill&&g.plan.length)?'Claude’s dashed guide restarts at the refill.':'Solid lines show usage. The dashed line is your pace guide.'+(graphs.some(pathToFull)?' The faint line reaches 100% at the reset.':'');
 return <section className="chart-box" aria-label="Usage history">
  <div className="line chart-header"><Heading>{daily?'Daily usage':'Weekly pace'}</Heading>
   {settings&&<button className="guide-action" id="edit-budget" type="button" onClick={()=>settings('pace')} title="Change the pace line for all providers"><SlidersHorizontal/>{labels[guideMode(schedule)]}</button>}
   {!fixedMode&&<Segments items={['Week','Days']} value={mode} onChange={pick} label="Chart view"/>}</div>
  <p className="chart-caption">{description}</p>
  <Graph graphs={graphs} daily={daily} zone={zone} focus={active==='All'?(focus||emphasized?.toLowerCase()):null} showPlan={true}/>
  <div className="legend" role="group" aria-label="Filter usage history">
   {accounts.map(a=><button type="button" key={a.name} aria-pressed={active==='All'||active===a.name}
     title={active===a.name?'Show all accounts':'Focus on '+a.name} onClick={()=>filter(active===a.name?'All':a.name)}
     onPointerEnter={e=>{if(e.pointerType==='mouse')setFocus(a.name.toLowerCase())}} onPointerLeave={()=>setFocus(null)}
     data-brand={a.name}><i/>{a.name}{!a.graph.segments.length&&<small> · No history yet</small>}</button>)}
   {graphs.some(g=>daily?g.days.length:g.plan.length)?<span className="guide-key">{daily?'Budget':'Pace guide'}</span>:null}
   {active!=='All'&&accounts.length>1&&<button type="button" onClick={()=>filter('All')}>Show all</button>}
  </div>
 </section>;
}
