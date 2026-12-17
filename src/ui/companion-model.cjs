'use strict';
const known=v=>Number.isFinite(v)?v:null;
const Duet=require('../providers/duet-credit.cjs');
const recent=(at,now)=>Number.isFinite(at)&&now>=at&&now-at<=15*60000;
const labels={week:'Weekly',session:'5-hour',fable:'Fable weekly'};
function account(provider,now,offline){
 const {name,orbit:a={}}=provider;
 const ended=Number.isFinite(a.expires)&&now>=a.expires;
 const available=!offline&&a.status!=='signin'&&recent(a.observed,now);
 const current=!!(available&&a.current&&!ended&&Number.isFinite(a.week));
 const day=current&&Number.isFinite(a.allocated)&&(!a.periodEnd||now<a.periodEnd);
 const week={kind:'week',remaining:a.week,observedAt:a.observed,reset:a.expires};
 const limits=[a.session,week,a.fable].filter(Boolean).map(r=>{
  const pending=Number.isFinite(r.reset)&&now>=r.reset;
  const good=!offline&&a.status!=='signin'&&recent(r.observedAt,now)&&!pending&&r.reset>now&&(r!==week||current);
  const left=good?known(r.remaining):null;
  const last=left===null&&!pending?(known(r.remaining)??(r===week?known(a.previous):null)):null;
  return {name,kind:r.kind,label:labels[r.kind],left,last,pending,reset:r.reset,observed:r.observedAt};
 });
 const status=offline?'offline':a.status==='signin'?'signin':ended?'reset':current?'ready':a.status==='ready'?'stale':a.status||'unavailable';
 const duet=name==='Claude'&&Duet.view(provider.duet,now);
 if(duet?.status==='fresh'&&offline)duet.status='stale';
 return {name,...(duet?{duet}:{}),limits,observed:a.observed,current,ended,status,week:current?a.week:null,
  bank:current&&a.bank?.status==='available'?known(a.bank.remaining):null,
  today:day?known(a.today):null,allocated:day?a.allocated:null,used:day?known(a.used):null,
  dial:day?known(a.dial):null,estimated:!!a.estimated};
}
// Use the same normalized week boundaries and percentage units as the desktop.
function series(p){
 const g=p.chart;
 const empty={name:p.name,plan:[],segments:[],days:[]};
 if(!g?.available||!(g.end>g.start))return empty;
 const point=row=>({x:(row.at-g.start)/(g.end-g.start),at:row.at,amount:row.used});
 return {...empty,start:g.start,end:g.end,refill:g.refill??null,delta:known(g.gap),decreases:g.decreases,
  segments:g.segments.map(seg=>seg.map(point)),plan:g.ideal.map(point),
  latest:g.latest&&!g.latestConflict?point(g.latest):null,
  days:(p.allowances?.days||[]).map(d=>({
   key:d.day,at:d.start,current:d.current,future:d.future,used:known(d.actual?.used),
   budget:known(d.allowance),reference:d.allowanceKind!=='saved',partial:d.actual?.lowerBound,estimated:d.actual?.interpolated
  }))};
}
module.exports={account,series};
