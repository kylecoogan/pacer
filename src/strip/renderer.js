'use strict';
const root=document.documentElement;
const readings=document.querySelector('.readings');
const knownProviders=new Set(['Codex','Claude','Gemini']);
const finite=Number.isFinite;
let state=null;

function text(node,value){
 if(node.textContent!==value)node.textContent=value;
}

function makePane(name){
 const pane=document.getElementById('strip-provider').content.firstElementChild.cloneNode(true);
 pane.id=name.toLowerCase();
 pane.classList.add(pane.id);
 pane.dataset.provider=name;
 pane.setAttribute('aria-label',name+' usage');
 pane.querySelector('.provider-mark use').setAttribute('href','#mark-'+pane.id);
 pane.querySelector('.provider-name').textContent=name;
 if(name!=='Claude')pane.querySelectorAll('.session,.session-reset').forEach(node=>node.remove());
 return pane;
}

function syncPanes(models){
 const enabled=models.filter(m=>knownProviders.has(m.name));
 const names=new Set(enabled.map(m=>m.name));
 const focused=document.activeElement?.closest('.pane');
 for(const pane of readings.querySelectorAll('.pane')){
  if(!names.has(pane.dataset.provider))pane.remove();
 }
 enabled.forEach(({name},index)=>{
  const pane=document.getElementById(name.toLowerCase())||makePane(name);
  const here=readings.children[index];
  if(here!==pane)readings.insertBefore(pane,here||null);
 });
 root.dataset.providers=String(names.size);
 if(focused&&!focused.isConnected){
  (readings.querySelector('.pane-open')||document.getElementById('open-dashboard')).focus();
 }
 return enabled;
}

// Keep the original reading in details. A tiny balance must not look exhausted.
function percent(value){
 if(!finite(value))return '-';
 if(value>0&&value<.05)return '<0.1%';
 if(value<100&&value>=99.95)return '>99.9%';
 return Number(value.toFixed(1))+'%';
}
function dailyAmount(value){
 if(!finite(value))return '-';
 const amount=Math.abs(value);
 return amount>0&&amount<.005?'<0.01':amount.toFixed(2);
}

function statusText(model,collection,checking){
 if(collection?.short==='sign-in')return 'Sign in';
 if(model.status==='reset')return 'Reset';
 if(collection?.state==='stale'||model.status==='stale')return 'Stale';
 if(checking||collection?.state==='refreshing')return 'Checking';
 const labels={error:'Failed',offline:'Offline',paused:'Paused',connecting:'Waiting',unavailable:'No data'};
 if(labels[collection?.state])return labels[collection.state];
 if(collection?.text&&collection.text!=='age unknown')return collection.text;
 return labels[model.status]||(finite(model.weeklyRemaining)?'Ready':'No data');
}

function renderPane(source,checkState,now){
 const current=window.stripDisplay.current(source,now);
 const ended=window.readingHistory.afterWeeklyReset(source,now)||current.status==='reset';
 const model=ended
  ?{...current,status:'reset',daily:null,usedToday:null,weeklyRemaining:null,resetAt:null}
  :window.readingHistory.model(current);
 const {name,daily,weeklyRemaining,historical}=model;
 const collection=window.readingHistory.label(model,now);
 const pane=document.getElementById(name.toLowerCase());
 const node=selector=>pane.querySelector(selector);
 const checking=checkState?.state==='checking';
 const negative=finite(daily)&&daily<0;
 pane.dataset.status=model.status;
 pane.dataset.collection=collection?.state||model.status;
 pane.dataset.historical=String(!!historical);
 pane.dataset.observedAt=model.observedAt||'';
 pane.dataset.negative=String(negative);
 const age=node('.refresh-age');
 const reason=ended?'Weekly reset reached. Waiting for a fresh reading.':
  !finite(daily)&&finite(weeklyRemaining)?model.status==='unknown'&&model.dailyPeriodEnd&&now>=Date.parse(model.dailyPeriodEnd)
   ?'The daily budget period ended. Waiting for the new morning baseline.'
   :model.reason||'Daily baseline unavailable.':'';
 text(age,checkState?.state==='error'&&collection?.short!=='sign-in'?'Failed':statusText(model,collection,checking));
 age.title=[checkState?.message,collection?.text,collection?.reason,reason].filter(Boolean).join(' · ');
 const dayLabel=historical?(negative?'Was over':'Saved day'):(negative?'Over today':'Left today');
 const weekLabel=historical?'Saved wk':'Week left';
 text(node('.balance .field-label'),dayLabel);
 text(node('.week .field-label'),weekLabel);
 text(node('.value'),dailyAmount(daily));
 text(node('.unit'),finite(daily)?'%':'');
 text(node('.week-value'),percent(weeklyRemaining));
 text(node('.used-value'),window.stripFormat.used(model.usedToday));
 text(node('.used-unit'),finite(model.usedToday)?'pp':'');

 const manual=window.manualResets.current(model.manualResets,now);
 const banked=node('.manual-reset-value');
 text(banked,manual.compact);
 banked.dataset.manualStatus=manual.status;
 banked.dataset.manualCount=String(manual.remaining??'');
 banked.setAttribute('aria-label',manual.aria);
 const wake=model.resetAt?window.wakeDays.remaining(model.resetAt,model.wakePreferences,now):null;
 text(node('.countdown'),wake?window.wakeDays.format(wake.days):'-');
 if(name==='Claude'){
  text(node('.session-value'),percent(model.sessionRemaining));
  text(node('.session-countdown'),model.sessionResetAt?window.stripFormat.countdown(model.sessionResetAt,now):'-');
 }

 const open=node('.pane-open');
 const summary=[
  'Open dashboard. '+name,age.textContent,
  historical?'Saved reading. Current guidance unavailable':'',
  finite(daily)?dayLabel+' '+dailyAmount(daily)+' percentage points':'Daily plan unavailable',
  finite(weeklyRemaining)?(historical?'Saved weekly balance ':'Week left ')+weeklyRemaining+'%':'Weekly balance unavailable'
 ];
 open.setAttribute('aria-label',summary.filter(Boolean).join('. '));
 open.setAttribute('aria-description',[
  age.title,
  finite(model.usedToday)?'Used today '+model.usedToday+' budget points':'',
  wake?window.wakeDays.format(wake.days)+' wake-days left, '+wake.dayHours+' scheduled hours each':'',
  model.resetAt?'Weekly reset '+window.wakeDays.resetLabel(model.resetAt,model.wakePreferences):'',
  finite(model.sessionRemaining)?'Five-hour budget '+percent(model.sessionRemaining)+', reset '+window.stripFormat.countdown(model.sessionResetAt,now):'',
  manual.aria
 ].filter(Boolean).join('. '));
}

function tick(){
 if(!state||state.expanded)return;
 const now=Date.now();
 for(const model of state.models)renderPane(model,state.checks?.[model.name],now);
}

const updateRefresh=window.PacerChecks.bind(document.getElementById('strip-refresh'),()=>window.pacerStrip.action('check-all'));
function render(next){
 root.dataset.expanded=String(!!next.expanded);
 document.getElementById('full-dashboard').hidden=!next.expanded;
 window.fullPacerDashboard.render(next);
 state=next;
 if(next.expanded)return;
 updateRefresh(next);
 const vertical=next.orientation==='vertical';
 root.dataset.orientation=vertical?'vertical':'horizontal';
 state={...next,models:syncPanes(next.models)};
 if(vertical&&state.models.length>1)readings.setAttribute('aria-description','Scroll or press Tab to reach every provider.');
 else readings.removeAttribute('aria-description');
 const orientation=document.getElementById('orientation');
 orientation.setAttribute('aria-pressed',String(vertical));
 orientation.title=vertical?'Switch to horizontal strip':'Switch to vertical strip';
 const dashboard=document.getElementById('open-dashboard');
 dashboard.title=next.dashboardMode==='window'?'Open dashboard window':'Open fullscreen dashboard';
 dashboard.setAttribute('aria-label',dashboard.title);
 document.getElementById('pin').setAttribute('aria-pressed',String(!!next.alwaysOnTop));
 tick();
}

for(const [id,action] of [['phone','phone'],['dash-phone','phone'],['orientation','orientation'],['pin','pin'],
 ['menu','menu'],['close','hide']]){
 document.getElementById(id).addEventListener('click',()=>window.pacerStrip.action(action));
}
// The dashboard opens in the view that was used last.
const openDashboard=()=>window.pacerStrip.action(state?.dashboardMode==='window'?'window':'fullscreen');
document.getElementById('open-dashboard').addEventListener('click',openDashboard);
readings.addEventListener('click',event=>{
 const button=event.target.closest('button');
 if(!button||button.disabled||event.detail>1)return;
 if(button.matches('.pane-open'))openDashboard();
});
readings.addEventListener('dblclick',event=>{
 if(event.target.closest('.pane')&&!event.target.closest('button'))window.pacerStrip.action('menu');
});
readings.addEventListener('focusin',event=>{
 if(state?.orientation==='vertical'&&event.target.matches(':focus-visible')){
  event.target.closest('.pane')?.scrollIntoView({block:'nearest',inline:'nearest'});
 }
});
window.pacerStrip.onState(render);
window.pacerStrip.ready();
setInterval(tick,1000);
