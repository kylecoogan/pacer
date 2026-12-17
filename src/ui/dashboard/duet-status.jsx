import React from 'react';
import Duet from '../../providers/duet-credit.cjs';

const usd=cents=>'$'+(cents/100).toFixed(2);
const pacific=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const stamp=iso=>pacific.format(Date.parse(iso))+' PT';
function reading(account,now){
 if(account?.name!=='Claude')return null;
 const credit=Duet.view(account.duet,now);
 if(credit?.status==='fresh'&&account.duet.status==='stale')credit.status='stale';
 return credit;
}
function timing(c){
 return Date.parse(c.resetAt)<Date.parse(c.expiresAt)?'Resets '+stamp(c.resetAt):'Ends '+stamp(c.expiresAt);
}
function summary(c){
 return c.status==='reset'?'Week reset · waiting for Claude':
  (c.status==='fresh'?usd(c.remainingCents)+' left':'Last seen · '+usd(c.remainingCents)+' left');
}
export function DuetStatus({account,now=Date.now(),compact=false,zone}){
 const c=reading(account,now);
 if(!c||c.status==='expired')return null;
 const end=Date.parse(c.resetAt)<Date.parse(c.expiresAt)?c.resetAt:c.expiresAt;
 const resetLabel=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:zone||undefined}).format(Date.parse(end));
 const note=(c.status==='stale'?'Out of date. ':'')+'Claude Desktop · '+stamp(c.observedAt)+'. '+(c.status==='reset'?'Check Claude Usage for this week.':timing(c)+'.');
 return <span className="duet-status" title={note}>
  <strong>Duet</strong> · {summary(c)}
  {compact&&c.status!=='reset'&&<time dateTime={end}>{end===c.expiresAt?'Ends ':'Resets '}{resetLabel}</time>}
  {!compact&&<small style={{display:'block'}}>{note}</small>}
 </span>;
}
export function DuetDetails({account,now=Date.now()}){
 if(account?.name!=='Claude')return null;
 const c=reading(account,now);
 const ended=now>=Date.parse(Duet.expiresAt);
 const balance=c&&c.remainingCents!==null;
 return <section className="fact">
  <div className="line"><h3>Claude Duet</h3>{c&&!ended&&<b>{summary(c)}</b>}</div>
  {ended?<p>The November promotion ended on January 8, 2027 at 11:59 PM PT.</p>:<>
   {balance&&<p>{usd(c.limitCents-c.remainingCents)} of {usd(c.limitCents)} used as of {stamp(c.observedAt)}. {timing(c)}. {c.status==='stale'?'This is the last reading Pacer saw. It may be out of date.':''}</p>}
   <p>On Windows, open Claude Desktop → Settings → Usage on the account or Team with the offer. Pacer reads that screen automatically. Your Claude Code account may be different.</p>
   <p>Unused credit expires each week. The offer ends January 8, 2027 at 11:59 PM PT, with up to $3,500 total used. Most work inside Duet uses credit first, including coding in its own tasks. Afterward, plan limits apply, followed by paid usage credits if enabled.</p><p>Separate Claude Code and Cowork sessions, fast mode and long context that needs usage credits are excluded. Fable coverage depends on your plan and rollout.</p>
  </>}
 </section>;
}
