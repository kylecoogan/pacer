(function(root,factory){const node=typeof module==='object'&&module.exports,api=factory(node?require('../pace/weekly-series.js'):root.WeeklySeries);if(node)module.exports=api;else root.PacerUsageGuide=api;})(typeof globalThis==='object'?globalThis:this,function(Series){
 'use strict';
 const finite=v=>typeof v==='number'&&Number.isFinite(v),EPS=1e-8,esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
 // Invert only the plotted ideal segments. A plateau is an interval, never an arbitrary midpoint.
 function intersection(v){
  const p=v?.latest,clock=v?.clockAt??v?.now,points=v?.plan?.points||v?.ideal;
  if(!v?.available||!p||!finite(p.at)||!finite(p.used)||p.used<0||p.edge||v.latestConflict||!finite(v.start)||!finite(v.end)||v.end<=v.start||p.at<v.start||p.at>=v.end||finite(clock)&&p.at>clock||!v.points?.some(r=>r.at===p.at&&r.used===p.used))return null;
  const base={used:p.used,observedAt:p.at,saved:!!(v.stale||v.ended||v.saved||['offline','error','paused','stale','cached','reset'].includes(v.sourceState)),kind:'unconfirmed',from:null,to:null};
  if(!Array.isArray(points)||points.length<2||points.some((r,i)=>!finite(r.at)||!finite(r.used)||i&&(r.at<=points[i-1].at||r.used<points[i-1].used-EPS)))return base;
  const hits=[];
  for(let i=1;i<points.length;i++){
   const a=points[i-1],b=points[i],left=Math.max(v.start,a.at),right=Math.min(v.end,b.at);if(left>right)continue;
   const slope=(b.used-a.used)/(b.at-a.at),low=a.used+slope*(left-a.at),high=a.used+slope*(right-a.at);
   if(p.used<low-EPS||p.used>high+EPS)continue;
   if(Math.abs(high-low)<=EPS){if(Math.abs(p.used-low)<=EPS)hits.push({from:left,to:right});}
   else {const at=clamp(a.at+(p.used-a.used)/slope,left,right);hits.push({from:at,to:at});}
  }
  if(!hits.length)return {...base,kind:'outside'};
  const from=Math.min(...hits.map(h=>h.from)),to=Math.max(...hits.map(h=>h.to));return {...base,kind:to-from>1?'range':'point',from,to};
 }
 function labels(v,hit){
  const zone=v.zone||v.cycle?.preferences?.timezone||'America/Los_Angeles',prefix=hit.saved?'Saved ideal':'Ideal';
  if(hit.kind==='unconfirmed')return {short:prefix+' unconfirmed',full:'The saved ideal trajectory is unconfirmed; no crossing time is assumed.'};
  if(hit.kind==='outside')return {short:v.window==='today'?'Ideal outside this day':'No ideal crossing',full:'The reported '+hit.used+'% used has no crossing within this plotted ideal trajectory. No time outside the displayed period is assumed.'};
  const compact=t=>new Intl.DateTimeFormat('en-US',{timeZone:zone,month:'numeric',day:'numeric'}).format(t)+' '+new Intl.DateTimeFormat('en-US',{timeZone:zone,hour:'numeric',minute:'2-digit'}).format(t).replace(':00','').replace(/\s*AM/,'a').replace(/\s*PM/,'p'),full=t=>new Intl.DateTimeFormat('en-US',{timeZone:zone,month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(t);
  return {short:prefix+(hit.kind==='range'?' from ':' ')+compact(hit.from),lines:[prefix+(hit.kind==='range'?' from':''),compact(hit.from)],full:(hit.saved?'Saved reading. ':'')+'The ideal trajectory '+(hit.kind==='range'?'first reaches':'reaches')+' the reported '+Number(hit.used.toFixed(2))+'% used at approximately '+full(hit.from)+(hit.kind==='range'?' and stays at that level through '+full(hit.to)+'.':'.')+' The source observation was '+full(hit.observedAt)+'.'};
 }
 function annotation(v,g){
  const hit=g.hit===undefined?intersection(v):g.hit;if(!hit)return '';
  const {left,right,top,bottom,x,y}=g,py=y(hit.used),actualX=g.actualX??x(hit.observedAt),cx=hit.from===null?null:g.idealX?g.idealX(hit.from,hit.used):x(hit.from),endX=hit.to===null?null:g.idealX?g.idealX(hit.to,hit.used):x(hit.to);
  if(![left,right,top,bottom,py,actualX].every(finite)||right-left<35||bottom<=top||py<top-EPS||py>bottom+EPS||actualX<left-EPS||actualX>right+EPS)return '';
  const label=labels(v,hit),desired=g.font||12,multiline=label.lines&&label.short.length*desired*.64+10>right-left-6&&bottom-top>=desired*2.8+2,lines=multiline?label.lines:[label.short],longest=Math.max(...lines.map(s=>s.length)),font=Math.max(8,Math.min(desired,(right-left-20)/(longest*.64),(bottom-top-2)/(1.4*lines.length))),bw=Math.min(right-left-6,longest*font*.64+10),bh=Math.min(bottom-top,font*1.4*lines.length+2),mark=cx??actualX;
  const xs=[mark+10,mark-bw-10,left+3,right-bw-3].map(a=>clamp(a,left+3,right-bw-3)),ys=[py-bh-7,py+7,top+1,bottom-bh-1].map(a=>clamp(a,top,bottom-bh));let best=null;
  for(const bx of xs)for(const by of ys){const overlaps=(px,ry,r=7)=>px>=bx-r&&px<=bx+bw+r&&ry>=by-r&&ry<=by+bh+r;const score=(overlaps(actualX,py)?10000:0)+(cx!==null&&overlaps(cx,py)?8000:0)+Math.abs(bx+bw/2-mark)*.04+Math.abs(by+bh/2-py);if(!best||score<best.score)best={bx,by,score};}
  const {bx,by}=best,at=t=>new Date(t).toISOString(),radius=g.markerRadius||4,diamond=px=>'<path class="usage-ideal-crossing" d="M'+px+','+(py-radius)+'l'+radius+','+radius+' '+(-radius)+','+radius+' '+(-radius)+','+(-radius)+'Z"/>';
  let h='<g class="usage-guide" data-usage-guide="'+hit.kind+'" data-guide-observed-at="'+at(hit.observedAt)+'" data-guide-used="'+hit.used+'" data-guide-saved="'+hit.saved+'"'+(hit.from===null?'':' data-ideal-crossing-at="'+at(hit.from)+'" data-ideal-crossing-end="'+at(hit.to)+'"')+' aria-label="'+esc(label.full)+'"><desc>'+esc(label.full)+'</desc><line class="usage-level-guide" x1="'+left+'" x2="'+right+'" y1="'+py+'" y2="'+py+'"/>';
  if(cx!==null)h+='<path class="usage-guide-leader" d="M'+cx+','+py+'L'+clamp(cx,bx,bx+bw)+','+clamp(py,by,by+bh)+'"/>';
  h+='<rect class="usage-guide-box" x="'+bx+'" y="'+by+'" width="'+bw+'" height="'+bh+'" rx="3"/><text class="usage-guide-label" font-size="'+font+'" x="'+(bx+bw/2)+'" y="'+(by+1+font*1.1)+'" text-anchor="middle">'+lines.map((text,i)=>'<tspan x="'+(bx+bw/2)+'" dy="'+(i?font*1.4:0)+'">'+esc(text)+(i<lines.length-1?' ':'')+'</tspan>').join('')+'</text>';
  if(cx!==null)h+=diamond(cx)+(Math.abs(endX-cx)>7?diamond(endX):'');
  return h+'</g>';
 }
 function history(w,now=Date.now()){
  const points=(w?.chart||[]).filter(r=>finite(r.x)&&finite(r.used)&&finite(Date.parse(r.at))&&Date.parse(r.at)<=now).map(r=>({at:Date.parse(r.at),used:r.used,axisX:r.x})),latest=points.at(-1)||null,start=Date.parse(w?.startAt),end=Date.parse(w?.resetAt),preferences=w?.fixed?.preferences||w?.lastKnown?.fixed?.preferences;
  let plan=null;if(Series&&preferences&&finite(start)&&finite(end)&&end>start){const prefs={...preferences,...(w.chartAxis==='weighted waking time'?{}:{weekdayWeights:[1,1,1,1,1,1,1]})};try{plan=Series.ideal({startAt:w.startAt,resetAt:w.resetAt,preferences:prefs});}catch{}}
  return {available:true,start,end,now,clockAt:now,latest,points,plan,cycle:{preferences:preferences||{}},latestConflict:!!latest&&points.some(r=>r.at===latest.at&&r.used!==latest.used),stale:!w?.numeric||!latest||now-latest.at>15*60000,ended:now>=end,sourceState:w?.status};
 }
 return {intersection,labels,annotation,history};
});
