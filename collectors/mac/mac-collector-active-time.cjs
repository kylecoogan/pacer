(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.ActiveTime=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 const HOUR=3600000,QUARTER=900000,LIMIT=20000,cache=new Map(),zones=new Set(),defaults={timezone:'America/Los_Angeles',startHour:8,endHour:24};
 function prefs(p={}){const s={...defaults,...p};if(!Number.isInteger(s.startHour)||!Number.isInteger(s.endHour)||s.startHour<0||s.endHour>24||s.startHour>s.endHour)throw new Error('Active hours must be whole hours from 0 to 24 with start before end.');if(!zones.has(s.timezone)){new Intl.DateTimeFormat('en',{timeZone:s.timezone});zones.add(s.timezone);}return s;}
 // The local day and hour never change inside a 15-minute block of UTC, so each block is formatted once. Collectors
 // ask for thousands of saved readings at a time; formatting each one held up their answers for over 10 seconds.
 function parts(t,p){
  let zone=cache.get(p.timezone);if(!zone)cache.set(p.timezone,zone={blocks:new Map()});
  const block=Math.floor(t/QUARTER),known=zone.blocks.get(block);if(known)return {...known};
  const value=format(t,p,zone);if(zone.blocks.size>=LIMIT)zone.blocks.clear();zone.blocks.set(block,value);return {...value};
 }
 function format(t,p,zone){let f=zone.format;if(!f){f=new Intl.DateTimeFormat('en-US',{timeZone:p.timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'});zone.format=f;}const o={};for(const x of f.formatToParts(t))if(x.type!=='literal')o[x.type]=x.value;return {hour:Number(o.hour),day:o.year+'-'+o.month+'-'+o.day};}
 function segments(start,end,p,visit){
  // Pacific timezone offsets and transitions align to UTC hour boundaries. Non-hour-offset zones use 15-minute boundaries.
  const STEP=900000;for(let t=start;t<end;){const next=Math.min(end,(Math.floor(t/STEP)+1)*STEP),local=parts((t+next)/2,p);if(visit(t,next,local)===false)return;t=next;}
 }
 function duration(start,end,p={},day=null){p=prefs(p);if(end<=start)return 0;let amount=0;segments(start,end,p,(a,b,l)=>{if(l.hour>=p.startHour&&l.hour<p.endHour&&(!day||l.day===day))amount+=b-a;});return amount;}
 function advance(start,hours,p={}){p=prefs(p);if(hours<0||!Number.isFinite(hours)||p.startHour===p.endHour)return null;if(hours===0)return start;let left=hours*HOUR,result=null;segments(start,start+366*24*HOUR,p,(a,b,l)=>{if(l.hour<p.startHour||l.hour>=p.endHour)return;if(left<=b-a){result=a+left;return false;}left-=b-a;});return result;}
 function quiet(t,p={}){p=prefs(p);const h=parts(t,p).hour;return h<p.startHour||h>=p.endHour;}
 function dayStart(t,p={}){p=prefs(p);const day=parts(t,p).day;let lo=Math.floor(t-36*HOUR),hi=Math.floor(t);while(hi-lo>1){const mid=Math.floor((lo+hi)/2);if(parts(mid,p).day<day)lo=mid;else hi=mid;}return hi;}
 function hourBoundary(t,h,p={}){p=prefs(p);const midnight=dayStart(t,p),day=parts(midnight,p).day;for(let at=midnight;at<midnight+27*HOUR;at+=900000){const local=parts(at,p);if(local.day===day&&local.hour>=h)return at;}throw new Error('Local allocation boundary unavailable.');}
 function wakingPeriod(t,p={}){p=prefs(p);const hour=p.startHour===24?0:p.startHour;let midnight=dayStart(t,p),start=hourBoundary(midnight,hour,p);if(t<start){midnight=dayStart(midnight-1,p);start=hourBoundary(midnight,hour,p);}const nextMidnight=dayStart(midnight+36*HOUR,p),end=hourBoundary(nextMidnight,hour,p);return {day:parts(start,p).day,start,end};}
 return {defaults,prefs,parts,duration,advance,quiet,dayStart,hourBoundary,wakingPeriod,HOUR};
});
