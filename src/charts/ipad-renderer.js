'use strict';
window.PacerIPad=(function(){
 let previous=null,previousModes=null,charts=[],allowances=[];
 function draw(){
  for(const hero of document.querySelectorAll('#ipad-cards .hero-number')){hero.style.fontSize='';for(let attempt=0;attempt<3&&hero.scrollWidth>hero.clientWidth+1;attempt++){const size=parseFloat(getComputedStyle(hero).fontSize);hero.style.fontSize=Math.max(28,size*hero.clientWidth/hero.scrollWidth*.96)+'px';}}
  const maximum=Math.ceil(Math.max(100,...charts.filter(c=>c.available).map(c=>c.maxUsed))/25)*25,allowanceMaximum=Math.ceil(Math.max(5,...allowances.map(a=>a.maximum||0))/5)*5;
  for(const plot of document.querySelectorAll('#ipad-cards [data-weekly-plot]')){const v=charts.find(c=>c.provider===plot.dataset.weeklyPlot);if(v?.available){plot.innerHTML=WeeklyChart.svg(v,plot.clientWidth,plot.clientHeight,maximum);const svg=plot.querySelector('svg'),marker=svg.querySelector('[data-ideal-current],[data-actual-current]');for(const line of svg.querySelectorAll('[data-actual-segment]'))svg.insertBefore(line,marker);}}
  for(const plot of document.querySelectorAll('#ipad-cards [data-allowance-plot]')){const v=allowances.find(c=>c.provider===plot.dataset.allowancePlot);if(v?.available)plot.innerHTML=AllowanceChart.svg(v,plot.clientWidth,plot.clientHeight,allowanceMaximum);}
  for(const bar of document.querySelectorAll('#ipad-cards [data-remaining]'))bar.style.width=bar.dataset.remaining+'%';
 }
 function render(data,offline=false,force=false){
  const modes=data.providers.map(p=>!!(offline||!p.available||p.historical||Date.now()-Date.parse(p.observedAt)>15*60000||p.week?.resetAt&&Date.now()>=Date.parse(p.week.resetAt))),key=JSON.stringify(modes);
  if(!force&&data===previous&&key===previousModes)return;previous=data;previousModes=key;
  charts=data.providers.map((p,i)=>({...p.chart,delta:p.chart?.gap??null,plan:p.chart?.hasPlan?{points:p.chart.ideal}:null,...(modes[i]?{stale:true,...(offline?{sourceState:'offline'}:{})}:{})}));allowances=data.providers.map(p=>p.allowances);
  document.getElementById('ipad-cards').innerHTML=data.providers.map((p,i)=>{
   const saved=modes[i];
   const view={...p,reason:p.reason||'Current guidance unavailable; last readings are saved.',...(saved?{available:false,historical:true,status:'cached',tone:'unknown',headline:'Saved reading · current guidance unavailable',freshness:'Saved source reading',baseline:'Saved values; current guidance unavailable.',pace:null,dailyRate:null,hero:{...p.hero,label:'Saved balance'},constraints:p.constraints.map(c=>({...c,available:false,historical:c.amount!==null}))}:{})};
   return PacerDashboardCard.render(view,charts[i],allowances[i],{observedAt:p.observedAt||''});
  }).join('');draw();
 }
 let resizeTimer=null;const resize=()=>{clearTimeout(resizeTimer);resizeTimer=null;if(document.documentElement.dataset.layout!=='ipad'||document.hidden)return;resizeTimer=setTimeout(()=>{resizeTimer=null;if(!document.hidden)draw();},120);};
 new ResizeObserver(resize).observe(document.getElementById('ipad-cards'));
 return {render,resize};
})();
