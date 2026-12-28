// Minimal streaming VT screen reconstruction. Raw terminal content is never persisted.
class Screen {
 constructor(cols=200,rows=80){this.cols=cols;this.rows=rows;this.grid=Array.from({length:rows},()=>Array(cols).fill(' '));this.x=0;this.y=0;this.pending='';}
 feed(text){let s=this.pending+text;this.pending='';for(let i=0;i<s.length;i++){let c=s[i];if(c==='\x1b'){
  if(i+1>=s.length){this.pending=s.slice(i);break;}
  if(s[i+1]===']'){let end=s.indexOf('\x07',i+2),st=s.indexOf('\x1b\\',i+2);if(end<0||st>=0&&st<end)end=st;if(end<0){this.pending=s.slice(i);break;}i=end+(s[end]==='\x1b'?1:0);continue;}
  if(s[i+1]==='['){const m=s.slice(i+2).match(/^([\d;?<>]*)([ -/]*)([@-~])/);if(!m){this.pending=s.slice(i);break;}i+=1+m[0].length;const p=m[1].replace(/[?<>]/g,'').split(';').map(Number),v=p[0]||1;switch(m[3]){case'H':case'f':this.y=Math.min(this.rows-1,(p[0]||1)-1);this.x=Math.min(this.cols-1,(p[1]||1)-1);break;case'A':this.y=Math.max(0,this.y-v);break;case'B':this.y=Math.min(this.rows-1,this.y+v);break;case'C':this.x=Math.min(this.cols-1,this.x+v);break;case'D':this.x=Math.max(0,this.x-v);break;case'G':this.x=Math.min(this.cols-1,v-1);break;case'J':if(p[0]===2||p[0]===3)this.grid.forEach(row=>row.fill(' '));break;case'K':if(p[0]===2)this.grid[this.y].fill(' ');else if(p[0]===1)this.grid[this.y].fill(' ',0,this.x+1);else this.grid[this.y].fill(' ',this.x);break;}continue;}
  i++;continue;
 }if(c==='\r'){this.x=0;continue;}if(c==='\n'){this.y++;if(this.y>=this.rows){this.grid.shift();this.grid.push(Array(this.cols).fill(' '));this.y=this.rows-1;}continue;}if(c==='\b'){this.x=Math.max(0,this.x-1);continue;}if(c<' ')continue;this.grid[this.y][this.x]=c;if(++this.x>=this.cols){this.x=0;this.y=Math.min(this.rows-1,this.y+1);}}
 }
 lines(){return this.grid.map(row=>row.join('').trimEnd());}
}
const Active=require('./active-time.js');
const zoneFormats=new Map();
function localInstant(year,month,day,hour,minute,timezone){let format=zoneFormats.get(timezone);if(!format){format=new Intl.DateTimeFormat('en-US',{timeZone:timezone,year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',hourCycle:'h23'});zoneFormats.set(timezone,format);}const guess=Date.UTC(year,month-1,day,hour,minute),matches=[];for(let t=guess-14*3600000;t<=guess+14*3600000;t+=60000){const p=format.formatToParts(t),o=Object.fromEntries(p.map(p=>[p.type,p.value]));if(+o.year===year&&+o.month===month&&+o.day===day&&+o.hour===hour&&+o.minute===minute)matches.push(t);}if(matches.length===1)return matches[0];throw Error(matches.length>1?'Displayed reset is ambiguous during DST; an exact offset is unavailable.':'Displayed local reset could not be resolved');}
function parseReset(text,now){const m=text.match(/^Resets (?:(\w{3}) (\d{1,2}),(?: (\d{4}),)? )?(\d{1,2})(?::(\d{2}))?(am|pm) \(([^)]+)\)/i);if(!m)return null;const zone=m[7],p=new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'numeric',day:'numeric'}).formatToParts(now),o=Object.fromEntries(p.map(p=>[p.type,p.value])),hour=+m[4]%12+(m[6].toLowerCase()==='pm'?12:0),months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];let year=m[3]?+m[3]:+o.year,month=m[1]?months.findIndex(x=>x.toLowerCase()===m[1].toLowerCase())+1:+o.month,day=m[2]?+m[2]:+o.day;if(!month||+m[4]<1||+m[4]>12||+(m[5]||0)>59)return null;let at=localInstant(year,month,day,hour,+(m[5]||0),zone);if(at+60000<now){if(m[1]){if(!m[3]&&month===1&&+o.month===12)at=localInstant(year+1,month,day,hour,+(m[5]||0),zone);else return null;}else{const next=new Date(Date.UTC(year,month-1,day+1));at=localInstant(next.getUTCFullYear(),next.getUTCMonth()+1,next.getUTCDate(),hour,+(m[5]||0),zone);if(at-now>5*3600000+60000)return null;}}return {resetAt:new Date(at).toISOString(),resetPrecisionMs:60000,displayedReset:text,timezone:zone};}
function parseUsage(lines,now=Date.now()){
 const text=lines.join('\n');
 if(/Showing last-known usage|usage endpoint is rate limited|Failed to load usage/i.test(text))return {cached:true,windows:[],reason:'Official usage UI reports cached or failed quota retrieval.'};
 if(!text.includes('Current week (all models)')&&!text.includes('Current session'))return null;
 if(/Refreshing[….]/.test(text))return null;
 const windows=[];for(const [label,slot,durationMs]of [['Current session','five_hour',5*3600000],['Current week (all models)','seven_day',7*86400000],['Current week (Fable)','seven_day_fable',7*86400000]]){
  const index=lines.findIndex(line=>(line.trim()+' ').startsWith(label+' '));if(index<0)continue;const following=lines.slice(index+1),boundary=following.findIndex(line=>/^Current (?:session|week)/.test(line.trim())),values=following.slice(0,boundary<0?4:Math.min(4,boundary)),used=values.join(' ').match(/(\d+(?:\.\d+)?)%\s*(?:\d+(?:\.\d+)?%\s*)?used/),reset=values.map(line=>parseReset(line.trim(),now)).find(Boolean);if(!used||!reset)return null;windows.push({slot,usedPercent:Number(used[1]),durationMs,...reset});
 }return windows.length?{cached:false,windows,extraUsageEnabled:/Usage credits are off/.test(text)?false:null}:null;
}
module.exports={Screen,parseUsage,parseReset,localInstant};
