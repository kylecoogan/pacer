import React,{useMemo} from 'react';
import {Check} from 'lucide-react';
import {labels,preset,hours} from '../pace-guide.cjs';
import {ideal} from '../../pace/weekly-series.js';
import './preset-choices.css';
const example=key=>hours(preset(key,'UTC'));
const captions={
 smooth:'A straight line from one weekly reset to the next.',
 waking:example('waking')+', every day. The line stays flat overnight.',
 workdays:'The line rises Monday to Friday and pauses on weekends.',
 workhours:example('workhours')+', Monday to Friday. Flat at all other times.',
 custom:'Choose your own hours and give busy days a larger share.'
};
// Every choice fills the same line so that selecting one never moves the list.
function HoursNote({schedule,guide,customizeGuide,guided}){
 if(guide==='custom')return <p className="pace-hours">{guided?'Next, choose your hours and days.':'Set your hours and days below.'}</p>;
 if(!hours(schedule))return <p className="pace-hours">All 24 hours count{guide==='workdays'?', Monday to Friday':''}.</p>;
 return <p className="pace-hours"><span>Usage outside these hours still counts.</span>
  <button type="button" id="change-hours" onClick={customizeGuide}>Change hours</button></p>;
}
export function GuideChoice({guide,chooseGuide,schedule,customizeGuide,guided=false}){
 return <div className="pace-picker">
  <div className="split-options pace-choices" role="group" aria-label="Pace guide">
   {Object.keys(labels).map(key=><button key={key} type="button" id={'guide-'+key} aria-pressed={guide===key} onClick={()=>chooseGuide(key)}>
    <span><strong>{labels[key]}</strong><small>{captions[key]}</small></span><Check aria-hidden="true"/>
   </button>)}
  </div>
  <HoursNote {...{schedule,guide,customizeGuide,guided}}/>
 </div>;
}
// One Monday-to-Monday example in a constant-offset zone keeps the labels
// aligned with the day boundaries. The live chart uses the provider cycle.
export function GuideExample({schedule,guide}){
 const series=useMemo(()=>schedule.startHour>=schedule.endHour?null:ideal({startAt:'2026-01-05T00:00:00Z',resetAt:'2026-01-12T00:00:00Z',preferences:{...schedule,timezone:'UTC'}}),[schedule]);
 const start=48,span=364,base=203;
 const points=series?.points.map(p=>[start+(p.at-series.start)*span/(series.end-series.start),base-p.used*1.76].join(',')).join(' ');
 return <figure className="pace-example">
  <svg viewBox="0 0 425 246" role="img" aria-label={labels[guide]+'. '+captions[guide]}>
   {[100,75,50,25,0].map(p=><g key={p} transform={'translate(0 '+(base-p*1.76)+')'}>
    <path d="M48 0H412" stroke="var(--line)"/>
    <text x="36" y="5" textAnchor="end">{p}%</text>
   </g>)}
   {['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((day,i)=><text key={day} textAnchor="middle" x={start+26+span*i/7} y={229}>{day}</text>)}
   {points&&<><polyline stroke="var(--blue)" strokeWidth="3.5" strokeDasharray="8 5" strokeLinejoin="round" points={points} fill="none"/><circle cx={start} cy={base} r="5" fill="var(--blue)"/><circle cx="412" cy="27" r="5" fill="var(--blue)"/></>}
  </svg>
  <figcaption>{points?'Example week · Share used by day':'Check the hours and days to see your pace line.'}</figcaption>
 </figure>
}
export function PaceSettings(props){
 return <section className="guide-section" aria-labelledby="guide-heading">
  <h2 id="guide-heading">Weekly pace guide</h2>
  <p className="intro">Compare usage with a reference line. It also guides daily estimates and local agent advice. Your provider’s limits stay the same.</p>
  <div className="guide-editor">
   <GuideChoice {...props}/>
   <GuideExample {...props}/>
  </div>
 </section>
}
