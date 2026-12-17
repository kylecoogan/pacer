'use strict';
function choose(displays,primaryId,saved={}){
 if(!displays.length)throw Error('No connected display is available');
 const exact=displays.find(d=>String(d.id)===String(saved.displayId)),primary=displays.find(d=>d.id===primaryId)||displays[0],missing=saved.displayId!=null&&!exact;
 const target=exact||(missing?primary:displays.find(d=>d.id!==primaryId)||primary);
 return {display:target,missing,notice:missing?'The saved display is unavailable. Using '+(target.label||'a connected display')+'.':displays.length===1?'Only one display is currently available.':null};
}
function items(displays,primaryId){return [...displays].sort((a,b)=>Number(b.id===primaryId)-Number(a.id===primaryId)||a.bounds.y-b.bounds.y||a.bounds.x-b.bounds.x||a.id-b.id).map((d,i)=>({id:d.id,label:'Display '+(i+1)+' · '+(d.label||'Monitor')+(d.id===primaryId?' (primary)':''),bounds:{...d.bounds},scaleFactor:d.scaleFactor}));}
module.exports={choose,items};
