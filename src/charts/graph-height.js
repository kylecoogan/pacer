'use strict';
(function(root){
 // Measure the original responsive layout in the same synchronous render pass.
 // This preserves the existing auto rows and widths rather than scaling text.
 function begin(area){const top=area?.scrollTop||0;area?.removeAttribute('data-tall-plots');return top;}
 function apply(area,scrollTop=0){
  if(!area)return false;
  const height=selector=>Math.max(0,...[...area.querySelectorAll(selector)].map(e=>e.getBoundingClientRect().height));
  const week=height('.weekly-graph .weekly-plot'),day=height('.allowance-graph .weekly-plot');
  const width=area.getBoundingClientRect().width-(area.offsetWidth-area.clientWidth);
  if(![week,day,width].every(v=>Number.isFinite(v)&&v>0))return false;
  const expandedRows=element=>{
   const rows=getComputedStyle(element).gridTemplateRows.split(/\s+/).map(Number.parseFloat);
   if(rows.length!==13||!rows.every(Number.isFinite))return null;
   return rows.map((value,index)=>(value+(index===6?2*week:index===10?2*day:0))+'px').join(' ');
  };
  const shared=expandedRows(area);if(shared)area.style.setProperty('--tall-shared-rows',shared);
  for(const card of area.querySelectorAll('.screen-card')){const rows=expandedRows(card);if(rows)card.style.setProperty('--tall-card-rows',rows);}
  area.style.setProperty('--tall-week-height',week*3+'px');
  area.style.setProperty('--tall-day-height',day*3+'px');
  area.style.setProperty('--graph-base-width',width+'px');
  area.dataset.graphHeightScale='3';area.dataset.tallPlots='true';
  area.scrollTop=scrollTop;
  return true;
 }
 root.PacerGraphHeight={begin,apply};
})(typeof window!=='undefined'?window:globalThis);
